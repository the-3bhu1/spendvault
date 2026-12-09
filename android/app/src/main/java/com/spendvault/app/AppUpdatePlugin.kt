package com.spendvault.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * In-app updates for sideloaded builds (src/services/AppUpdateService.ts). The web side finds a
 * newer release on GitHub; this side downloads its APK and hands it to Android's package installer.
 *
 * Only builds that declare REQUEST_INSTALL_PACKAGES can do this: sideloaded release APKs
 * (src/release/AndroidManifest.xml). Debug builds are a different package (.debug) that a release
 * APK can't update, and Play builds must not update themselves, so neither declares it, and
 * getInfo() reports selfUpdate=false there.
 *
 * Before the installer opens, the download is checked: it must be this app's package, newer than
 * what's installed, and signed with the same key. Android refuses a key mismatch anyway; checking
 * here turns its vague "App not installed" into a clear error, and never shows the user an
 * installer for something that isn't SpendVault.
 */
@CapacitorPlugin(name = "AppUpdate")
class AppUpdatePlugin : Plugin() {

    private val io = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun getInfo(call: PluginCall) {
        val info = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
        val declared = declaresInstallPermission(info)
        call.resolve(JSObject().apply {
            put("selfUpdate", declared)
            put("canInstall", canInstall())
            put("versionName", info.versionName)
            put("versionCode", versionCodeOf(info))
        })
    }

    /** Opens the system screen where "Install unknown apps" is allowed for SpendVault. */
    @PluginMethod
    fun openInstallSettings(call: PluginCall) {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        } else {
            Intent(Settings.ACTION_SECURITY_SETTINGS)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        call.resolve()
    }

    /**
     * Downloads `url` (a GitHub release asset of this app's repo), checks it, and opens the installer.
     * Emits "downloadProgress" { downloaded, total } while downloading; total is -1 when unknown.
     */
    @PluginMethod
    fun downloadAndInstall(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url is required")
        if (!url.startsWith(RELEASE_PREFIX)) return call.reject("Refusing to download from outside $RELEASE_PREFIX")
        if (!canInstall()) return call.reject("SpendVault is not allowed to install apps yet.", "INSTALL_NOT_ALLOWED")

        io.execute {
            try {
                val dir = File(context.cacheDir, "updates").apply { mkdirs() }
                dir.listFiles()?.forEach { it.delete() }
                val apk = File(dir, "SpendVault-update.apk")
                download(url, apk)
                verify(apk)
                install(apk)
                call.resolve()
            } catch (e: UpdateException) {
                call.reject(e.message, e.code)
            } catch (e: Exception) {
                call.reject("Update failed: ${e.message ?: e.javaClass.simpleName}", "FAILED", e)
            }
        }
    }

    private fun declaresInstallPermission(
        info: PackageInfo = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS),
    ): Boolean = info.requestedPermissions?.contains(Manifest.permission.REQUEST_INSTALL_PACKAGES) == true

    private fun canInstall(): Boolean =
        declaresInstallPermission() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls())

    private fun download(from: String, to: File) {
        // github.com answers a release download with a redirect to its asset host; both are https,
        // which HttpURLConnection follows on its own.
        val conn = (URL(from).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20_000
            readTimeout = 30_000
            instanceFollowRedirects = true
            setRequestProperty("Accept", "application/octet-stream")
        }
        try {
            if (conn.responseCode !in 200..299) throw UpdateException("Download failed (HTTP ${conn.responseCode}).", "DOWNLOAD_FAILED")
            val total = conn.contentLengthLong
            var done = 0L
            var lastSent = -1
            conn.inputStream.use { input ->
                to.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        done += n
                        val pct = if (total > 0) (done * 100 / total).toInt() else -1
                        if (pct != lastSent) {
                            lastSent = pct
                            notifyListeners("downloadProgress", JSObject().put("downloaded", done).put("total", total))
                        }
                    }
                }
            }
            if (total > 0 && done != total) throw UpdateException("Download was cut off. Try again.", "DOWNLOAD_FAILED")
        } finally {
            conn.disconnect()
        }
    }

    @Suppress("DEPRECATION")
    private fun verify(apk: File) {
        val pm = context.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val archive = pm.getPackageArchiveInfo(apk.path, flags)
            ?: throw UpdateException("The downloaded file is not a valid APK.", "INVALID_APK")
        if (archive.packageName != context.packageName) {
            throw UpdateException("The download is ${archive.packageName}, not SpendVault.", "INVALID_APK")
        }
        val installed = pm.getPackageInfo(context.packageName, flags)
        if (versionCodeOf(archive) <= versionCodeOf(installed)) {
            throw UpdateException("The download (${archive.versionName}) is not newer than this app (${installed.versionName}).", "NOT_NEWER")
        }
        val theirs = signerDigests(archive)
        // Some Android versions don't read an archive's signers; Android still enforces the match at
        // install time, so only a readable mismatch stops the update here.
        if (theirs.isNotEmpty() && theirs != signerDigests(installed)) {
            throw UpdateException("The download is not signed with SpendVault's key, so it can't update this app.", "SIGNATURE_MISMATCH")
        }
    }

    @Suppress("DEPRECATION")
    private fun signerDigests(info: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.let { if (it.hasMultipleSigners()) it.apkContentsSigners else it.signingCertificateHistory }
                ?: info.signatures
        } else {
            info.signatures
        }
        val sha = MessageDigest.getInstance("SHA-256")
        return sigs.orEmpty().map { sig -> sha.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) } }.toSet()
    }

    private fun install(apk: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }

    @Suppress("DEPRECATION")
    private fun versionCodeOf(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

    private class UpdateException(message: String, val code: String) : Exception(message)

    companion object {
        /** Release assets of this app's own repo, and nothing else. */
        const val RELEASE_PREFIX = "https://github.com/the-3bhu1/spendvault/releases/download/"
    }
}

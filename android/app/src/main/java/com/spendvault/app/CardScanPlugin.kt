package com.spendvault.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlin.math.abs

@CapacitorPlugin(
    name = "CardScan",
    permissions = [Permission(strings = [Manifest.permission.CAMERA], alias = "camera")]
)
class CardScanPlugin : Plugin() {

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        val ret = JSObject()
        ret.put("supported", context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY))
        call.resolve(ret)
    }

    @PluginMethod
    fun scan(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) launch(call)
        else requestPermissionForAlias("camera", call, "onCameraPermission")
    }

    @PermissionCallback
    private fun onCameraPermission(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) launch(call)
        else call.reject("Camera permission denied", "PERMISSION_DENIED")
    }

    private fun launch(call: PluginCall) {
        startActivityForResult(call, Intent(context, CardScanActivity::class.java), "onScanResult")
    }

    @ActivityCallback
    private fun onScanResult(call: PluginCall?, result: ActivityResult) {
        call ?: return
        val data = result.data
        val pan = data?.getStringExtra(CardScanActivity.EXTRA_PAN)
        if (result.resultCode != Activity.RESULT_OK || pan == null) {
            if (data?.getStringExtra(CardScanActivity.EXTRA_ERROR) != null) call.reject("Camera unavailable", "UNAVAILABLE")
            else call.reject("Cancelled", "CANCELLED")
            return
        }
        val ret = JSObject()
        ret.put("cardNumber", pan)
        if (data.hasExtra(CardScanActivity.EXTRA_EXPIRY_MONTH)) {
            ret.put("expiryMonth", data.getIntExtra(CardScanActivity.EXTRA_EXPIRY_MONTH, 0))
            ret.put("expiryYear", data.getIntExtra(CardScanActivity.EXTRA_EXPIRY_YEAR, 0))
        }
        data.getStringExtra(CardScanActivity.EXTRA_NETWORK)?.let { ret.put("network", it) }
        call.resolve(ret)
    }

    /**
     * Reads every line of text on a still photo (a gift card or e-voucher), for the TS parser in
     * giftCardParse.ts to make sense of. Unlike scan() there is no card-shaped frame and no parsing
     * here: a voucher puts its number, PIN, value and expiry anywhere on the page.
     *
     * Lines are returned as visual ROWS, top to bottom, each row's pieces joined left to right. A
     * voucher email is often a two-column table, and ML Kit splits "Card Number" and its value into
     * separate blocks; rejoining them by row puts each label back beside its value.
     */
    @PluginMethod
    fun debugLog(call: PluginCall) {
        val debuggable = (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
        if (debuggable) {
            val message = call.getString("message").orEmpty()
            message.chunked(3000).forEach { android.util.Log.d("SpendVaultOcr", it) }
        }
        call.resolve()
    }

    @PluginMethod
    fun recognizeImage(call: PluginCall) {
        val b64 = call.getString("base64")
        if (b64.isNullOrEmpty()) { call.reject("No image", "UNAVAILABLE"); return }
        val bitmap = try {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } catch (e: IllegalArgumentException) { null }
        if (bitmap == null) { call.reject("Unreadable image", "UNAVAILABLE"); return }

        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        recognizer.process(InputImage.fromBitmap(bitmap, 0))
            .addOnSuccessListener { text ->
                data class Piece(val text: String, val left: Int, val centerY: Float, val height: Int)
                val pieces = text.textBlocks.flatMap { block ->
                    block.lines.mapNotNull { line ->
                        val box = line.boundingBox ?: return@mapNotNull null
                        Piece(line.text, box.left, box.exactCenterY(), box.height())
                    }
                }.sortedBy { it.centerY }

                val rows = mutableListOf<MutableList<Piece>>()
                for (p in pieces) {
                    val row = rows.lastOrNull()
                    val rowCenter = row?.map { it.centerY }?.average()?.toFloat()
                    if (row != null && rowCenter != null && abs(p.centerY - rowCenter) < p.height * 0.5f) row.add(p)
                    else rows.add(mutableListOf(p))
                }
                val debuggable = (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
                if (debuggable) {
                    android.util.Log.d("SpendVaultOcr", "image ${bitmap.width}x${bitmap.height}, ${pieces.size} pieces, ${rows.size} rows")
                    pieces.forEachIndexed { i, p ->
                        android.util.Log.d("SpendVaultOcr", "piece $i y=${p.centerY.toInt()} x=${p.left} h=${p.height}: ${p.text}")
                    }
                }
                val lines = JSArray()
                rows.forEachIndexed { i, row ->
                    val joined = row.sortedBy { it.left }.joinToString(" ") { it.text }
                    if (debuggable) android.util.Log.d("SpendVaultOcr", "row $i: $joined")
                    lines.put(joined)
                }
                val ret = JSObject()
                ret.put("lines", lines)
                call.resolve(ret)
            }
            .addOnFailureListener { call.reject("Text recognition failed", "UNAVAILABLE") }
            .addOnCompleteListener { recognizer.close() }
    }
}

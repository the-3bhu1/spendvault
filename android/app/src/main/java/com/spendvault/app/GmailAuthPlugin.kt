package com.spendvault.app

import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import java.util.concurrent.Executors

/**
 * Read-only Gmail access for fetching credit card statements (src/services/GmailAuth.ts).
 *
 * Google's Android authorization API: no client ID or secret lives in the app. Google matches the
 * request to an "Android" OAuth client in the developer's Cloud project by this app's package name
 * and signing certificate, and returns a short-lived access token. Asking again later returns a fresh
 * token without any UI for as long as the grant stands; when the user must consent again (first time,
 * or after a Testing-mode project's grant lapses) the result carries a consent screen to show.
 *
 * authorize({ interactive: false }) never shows UI: it is what the daily background fetch uses, and
 * reports needsConsent instead.
 */
@CapacitorPlugin(name = "GmailAuth")
class GmailAuthPlugin : Plugin() {

    private var consentLauncher: ActivityResultLauncher<IntentSenderRequest>? = null
    private var pendingCall: PluginCall? = null
    private val io = Executors.newSingleThreadExecutor()

    override fun load() {
        // Registered here because plugins load during the activity's onCreate, and an activity result
        // launcher must be registered before the activity starts.
        consentLauncher = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { res ->
            val call = pendingCall ?: return@registerForActivityResult
            pendingCall = null
            try {
                val result = Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(res.data)
                resolveToken(call, result)
            } catch (e: Exception) {
                call.reject("Gmail access was not granted.", "CANCELLED")
            }
        }
    }

    @PluginMethod
    fun authorize(call: PluginCall) {
        val interactive = call.getBoolean("interactive", false) == true
        val request = AuthorizationRequest.builder()
            .setRequestedScopes(listOf(Scope(GMAIL_READONLY)))
            .build()
        Identity.getAuthorizationClient(activity).authorize(request)
            .addOnSuccessListener { result ->
                val intent = result.pendingIntent
                if (result.hasResolution() && intent != null) {
                    if (!interactive) {
                        call.resolve(JSObject().put("needsConsent", true))
                    } else if (pendingCall != null) {
                        call.reject("A Gmail sign-in is already open.", "BUSY")
                    } else {
                        pendingCall = call
                        consentLauncher?.launch(IntentSenderRequest.Builder(intent.intentSender).build())
                    }
                } else {
                    resolveToken(call, result)
                }
            }
            .addOnFailureListener { e ->
                call.reject("Couldn't connect to Gmail: ${e.message ?: e.javaClass.simpleName}", "FAILED", e)
            }
    }

    /** Drops a token Gmail rejected (401), so the next authorize() fetches a fresh one. */
    @PluginMethod
    fun clearToken(call: PluginCall) {
        val token = call.getString("token") ?: return call.reject("token is required")
        io.execute {
            try {
                GoogleAuthUtil.clearToken(context, token)
                call.resolve()
            } catch (e: Exception) {
                call.reject("clearToken failed", e)
            }
        }
    }

    private fun resolveToken(call: PluginCall, result: AuthorizationResult) {
        val token = result.accessToken
        if (token.isNullOrEmpty()) {
            call.reject("Google returned no access token.", "FAILED")
        } else {
            call.resolve(JSObject().put("accessToken", token))
        }
    }

    companion object {
        const val GMAIL_READONLY = "https://www.googleapis.com/auth/gmail.readonly"
    }
}

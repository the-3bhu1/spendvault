package com.spendvault.app

internal fun logDebug(tag: String, message: String) {
    if (BuildConfig.DEBUG) android.util.Log.d(tag, message)
}

package com.spendvault.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SmsReaderPlugin.class);
        registerPlugin(CardNfcPlugin.class);
        registerPlugin(CardScanPlugin.class);
        registerPlugin(CardSecretPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(GmailAuthPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
}

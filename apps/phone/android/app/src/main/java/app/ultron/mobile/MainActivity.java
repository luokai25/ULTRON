package app.ultron.mobile;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(UltronLocalAiPlugin.class);
        registerPlugin(UltronRuntimePlugin.class);
        registerPlugin(UltronCompanionPlugin.class);
        registerPlugin(UltronSecureStoragePlugin.class);
        registerPlugin(UltronProviderHttpPlugin.class);
        registerPlugin(UltronGoogleAuthPlugin.class);
        registerPlugin(UltronWebRenderPlugin.class);
        registerPlugin(UltronDownloadsPlugin.class);
        registerPlugin(UltronBrowserPlugin.class);
        registerPlugin(UltronUbuntuPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

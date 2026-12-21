#!/usr/bin/env bash
set -euo pipefail
APP=android/app/src/main
MANIFEST=$APP/AndroidManifest.xml

# Microphone permissions for proximity voice chat.
sed -i '/<application/i\    <uses-permission android:name="android.permission.RECORD_AUDIO" />\n    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />' "$MANIFEST"

# 1) Landscape + keep state on rotation/config changes
sed -i 's#<activity#<activity android:screenOrientation="sensorLandscape"#' "$MANIFEST"

# 2) Fullscreen theme + notch support
STYLES=$APP/res/values/styles.xml
sed -i 's#</style>#    <item name="android:windowFullscreen">true</item>\n    </style>#' "$STYLES"

# 3) Immersive sticky MainActivity + keep screen on
JAVA_DIR=$APP/java/com/azerplife/game
mkdir -p "$JAVA_DIR"
cat > "$JAVA_DIR/MainActivity.java" <<'JAVA'
package com.azerplife.game;

import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemUi();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }
}
JAVA

# 4) Launcher icons (use legacy PNGs, drop adaptive icon xml)
rm -rf "$APP"/res/mipmap-anydpi-v26
for d in mdpi hdpi xhdpi xxhdpi xxxhdpi; do
  for n in ic_launcher ic_launcher_round ic_launcher_foreground; do
    cp "resources/icons/$d.png" "$APP/res/mipmap-$d/$n.png"
  done
done
echo "Android patched."

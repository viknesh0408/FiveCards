package com.yuvina.app;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private boolean voiceAudioActive = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new AndroidAudioBridge(), "AndroidAudio");
        }
    }

    @Override
    public void onDestroy() {
        applyVoiceAudioRouting(false);
        super.onDestroy();
    }

    private void applyVoiceAudioRouting(final boolean active) {
        runOnUiThread(() -> {
            AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) {
                return;
            }
            voiceAudioActive = active;

            if (active) {
                audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    AudioDeviceInfo externalDevice = null;
                    AudioDeviceInfo speakerDevice = null;
                    for (AudioDeviceInfo device : audioManager.getAvailableCommunicationDevices()) {
                        int type = device.getType();
                        if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                || type == AudioDeviceInfo.TYPE_BLE_HEADSET
                                || type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                || type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                            externalDevice = device;
                            break;
                        }
                        if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            speakerDevice = device;
                        }
                    }
                    AudioDeviceInfo target = externalDevice != null ? externalDevice : speakerDevice;
                    if (target != null) {
                        audioManager.setCommunicationDevice(target);
                    }
                } else {
                    @SuppressWarnings("deprecation")
                    boolean hasHeadset = audioManager.isWiredHeadsetOn()
                            || audioManager.isBluetoothScoOn()
                            || audioManager.isBluetoothA2dpOn();
                    @SuppressWarnings("deprecation")
                    boolean useSpeaker = !hasHeadset;
                    @SuppressWarnings("deprecation")
                    Runnable setLegacySpeaker = () -> audioManager.setSpeakerphoneOn(useSpeaker);
                    setLegacySpeaker.run();
                }
            } else {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    audioManager.clearCommunicationDevice();
                } else {
                    @SuppressWarnings("deprecation")
                    Runnable clearLegacySpeaker = () -> audioManager.setSpeakerphoneOn(false);
                    clearLegacySpeaker.run();
                }
                audioManager.setMode(AudioManager.MODE_NORMAL);
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        if (voiceAudioActive) {
            applyVoiceAudioRouting(true);
        }
    }

    private class AndroidAudioBridge {
        @JavascriptInterface
        public void setVoiceAudioMode(final boolean active) {
            applyVoiceAudioRouting(active);
        }
    }
}

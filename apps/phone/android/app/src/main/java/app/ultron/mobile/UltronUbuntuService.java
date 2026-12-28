package app.ultron.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/** Keeps Android from stopping Ultron while something is running in Ubuntu. It runs only while work exists. */
public final class UltronUbuntuService extends Service {
    private static final String CHANNEL = "ultron_ubuntu";
    private static final int NOTIFICATION_ID = 7301;
    private PowerManager.WakeLock wakeLock;

    static void update(Context context, boolean busy) {
        Intent intent = new Intent(context, UltronUbuntuService.class);
        try {
            if (busy) ContextCompat.startForegroundService(context, intent);
            else context.stopService(intent);
        } catch (RuntimeException notAllowed) {
            // Android refuses to start it from the background; the job still runs while the app is alive.
        }
    }

    static void notify(Context context, int id, String title, String body) {
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        channel(manager);
        try {
            manager.notify(id, new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(context.getApplicationInfo().icon)
                .setContentTitle(title).setContentText(body).setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build());
        } catch (SecurityException notificationsOff) { /* optional */ }
    }

    private static void channel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Ultron Ubuntu", NotificationManager.IMPORTANCE_LOW));
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        channel((NotificationManager) getSystemService(NOTIFICATION_SERVICE));
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("Ultron is working in Ubuntu")
            .setContentText("Open Ultron to follow or stop it.")
            .setOngoing(true).build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTIFICATION_ID, notification);
        } catch (RuntimeException notAllowed) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wakeLock == null) {
            PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ultron:ubuntu");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(2 * 60 * 60 * 1000L);
        }
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}

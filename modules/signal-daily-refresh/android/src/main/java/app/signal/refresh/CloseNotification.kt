package app.signal.refresh

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit

internal object CloseNotification {
  const val TASK = "signal.market-close"
  const val EXTRA = "app.signal.refresh.closeDay"
  private const val CHANNEL = "us-market-close"
  private const val ID = 1831
  private fun prefs(context: Context) = context.getSharedPreferences(TASK, Context.MODE_PRIVATE)

  fun allowed(context: Context): Boolean {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return false
    return true
  }

  fun enable(context: Context, value: Boolean) {
    val prefs = prefs(context)
    if (!value && !prefs.getBoolean("enabled", false)) return
    if (prefs.getBoolean("enabled", false) != value) prefs.edit().putBoolean("enabled", value).commit()
    if (value && allowed(context)) {
      schedule(context)
    } else {
      WorkManager.getInstance(context).cancelAllWorkByTag(TASK).result.get()
      NotificationManagerCompat.from(context).cancel(ID)
    }
  }

  fun schedule(context: Context, afterDay: String? = null) {
    if (!prefs(context).getBoolean("enabled", false) || !allowed(context)) return
    val now = System.currentTimeMillis()
    var session = UsMarketCalendar.next(now)
    // WorkManager delays are elapsed time. A wall-clock correction can start today's job early.
    if (session.day == afterDay) session = UsMarketCalendar.next(session.closeAt + UsMarketCalendar.FEED_DELAY)
    val request = OneTimeWorkRequestBuilder<DailyRefreshWorker>()
      .setInputData(workDataOf("day" to session.day))
      .setInitialDelay(session.closeAt + UsMarketCalendar.FEED_DELAY - now, TimeUnit.MILLISECONDS)
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
      .setBackoffCriteria(BackoffPolicy.LINEAR, 15, TimeUnit.MINUTES)
      .addTag(TASK).build()
    WorkManager.getInstance(context).enqueueUniqueWork("$TASK.${session.day}", ExistingWorkPolicy.KEEP, request).result.get()
  }

  fun due(context: Context, day: String): Boolean {
    val now = System.currentTimeMillis()
    val session = UsMarketCalendar.latest(now)
    return day == session.day && now - session.closeAt < TimeUnit.HOURS.toMillis(14) &&
      prefs(context).getBoolean("enabled", false) && allowed(context) &&
      prefs(context).getString("lastPosted", "")!! < day
  }

  @Synchronized fun show(context: Context, day: String, body: String): Boolean {
    if (!due(context, day)) return true
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return false
    launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA, day)
    val tap = PendingIntent.getActivity(context, ID, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val manager = NotificationManagerCompat.from(context)
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "US market close", NotificationManager.IMPORTANCE_DEFAULT))
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.ic_close_recap)
      .setContentTitle("US market close · $day").setContentText(body.take(240))
      .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(240)))
      .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build()
    try { manager.notify(ID, notification) } catch (_: SecurityException) { return false }
    return prefs(context).edit().putString("lastPosted", day).commit()
  }
}

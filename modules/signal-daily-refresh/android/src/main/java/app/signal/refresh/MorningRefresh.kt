package app.signal.refresh

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit
import java.util.Calendar

internal enum class MorningStart { RUN, SKIP, RETRY }

internal object MorningRefresh {
  const val TAG = "signal.morning"
  private fun prefs(ctx: Context) = ctx.getSharedPreferences(TAG, Context.MODE_PRIVATE)

  @Synchronized fun enable(ctx: Context, enabled: Boolean) {
    val state = prefs(ctx)
    val work = WorkManager.getInstance(ctx)
    val migrate = !state.contains("enabled")
    if (migrate || state.getBoolean("enabled", false) != enabled) {
      if (enabled) enqueue(ctx, morningRun(afterDay = state.getString("completed", null)))
      else work.cancelAllWorkByTag(TAG).result.get()
      // Remove the old 24-hour timer after the replacement is durable.
      if (migrate) work.cancelUniqueWork("signal.daily-refresh").result.get()
      check(state.edit().putBoolean("enabled", enabled).commit())
    } else if (enabled) {
      enqueue(ctx, morningRun(afterDay = state.getString("completed", null)))
    }
  }

  private fun enqueue(ctx: Context, target: MorningRun) {
    val request = OneTimeWorkRequestBuilder<DailyRefreshWorker>()
      .setInputData(workDataOf("morningDay" to target.day)).addTag(TAG)
      .setInitialDelay(target.delay, TimeUnit.MILLISECONDS)
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES).build()
    WorkManager.getInstance(ctx).enqueueUniqueWork("$TAG.${target.day}", ExistingWorkPolicy.KEEP, request).result.get()
  }

  @Synchronized fun begin(ctx: Context, day: String): MorningStart {
    val state = prefs(ctx)
    if (!state.getBoolean("enabled", false)) return MorningStart.SKIP
    val now = Calendar.getInstance()
    val today = morningRun(now)
    val completed = state.getString("completed", null)
    if (day > today.day || (day == today.day && today.delay > 0)) return MorningStart.RETRY
    if (today.delay > 0) now.add(Calendar.DATE, -1)
    if (day < morningRun(now).day || (completed != null && day <= completed)) {
      enqueue(ctx, morningRun(afterDay = completed))
      return MorningStart.SKIP
    }
    enqueue(ctx, morningRun(afterDay = day))
    check(state.edit().putLong("started", System.currentTimeMillis()).commit())
    return MorningStart.RUN
  }

  @Synchronized fun complete(ctx: Context, day: String) {
    check(prefs(ctx).edit().putString("completed", day).commit())
  }

  fun jobs(ctx: Context) = WorkManager.getInstance(ctx).getWorkInfosByTag(TAG).get().filter { !it.state.isFinished }

  fun timing(ctx: Context): Map<String, Any> {
    val jobs = jobs(ctx)
    return mapOf("lastStart" to prefs(ctx).getLong("started", 0), "running" to jobs.any { it.state == WorkInfo.State.RUNNING },
      "nextAt" to (jobs.filter { it.state == WorkInfo.State.ENQUEUED }.minOfOrNull { it.nextScheduleTimeMillis } ?: 0L))
  }
}

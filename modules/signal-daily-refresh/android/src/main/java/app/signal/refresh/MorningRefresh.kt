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

  @Synchronized fun enable(ctx: Context, enabled: Boolean, minutes: List<Int>) {
    require(minutes.isNotEmpty() && minutes.all { it in 0..1439 })
    val times = minutes.distinct().sorted()
    val encoded = times.joinToString(",")
    val state = prefs(ctx)
    val work = WorkManager.getInstance(ctx)
    val now = Calendar.getInstance()
    val changed = state.getString("minutes", null) != encoded || state.getString("zone", null) != now.timeZone.id ||
      state.getBoolean("enabled", false) != enabled
    val generation = state.getLong("generation", 0) + if (changed) 1 else 0
    if (enabled) enqueue(ctx, MorningPlan(now, times).next(state.getString("completedSlot", null)), generation)
    if (changed) {
      // Keep the replacement durable before retiring pending jobs from an earlier
      // configuration (including the old fixed 4 am and 24-hour schedules).
      for (job in jobs(ctx)) if (!enabled || !job.tags.contains("$TAG.$generation"))
        work.cancelWorkById(job.id).result.get()
      if (!state.contains("minutes")) work.cancelUniqueWork("signal.daily-refresh").result.get()
      check(state.edit().putBoolean("enabled", enabled).putString("minutes", encoded)
        .putString("zone", now.timeZone.id).putLong("generation", generation).commit())
    }
  }

  private fun enqueue(ctx: Context, target: MorningRun, generation: Long) {
    val request = OneTimeWorkRequestBuilder<DailyRefreshWorker>()
      .setInputData(workDataOf("morningDay" to target.slot, "generation" to generation)).addTag(TAG).addTag("$TAG.$generation")
      .setInitialDelay((target.at - System.currentTimeMillis()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build())
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES).build()
    WorkManager.getInstance(ctx).enqueueUniqueWork("$TAG.$generation.${target.slot}", ExistingWorkPolicy.KEEP, request).result.get()
  }

  @Synchronized fun begin(ctx: Context, slot: String, generation: Long): MorningStart {
    val state = prefs(ctx)
    if (!state.getBoolean("enabled", false)) return MorningStart.SKIP
    val now = Calendar.getInstance()
    val times = state.getString("minutes", null)?.split(",")?.map(String::toInt) ?: listOf(DEFAULT_MINUTE)
    if (state.getString("zone", null) != now.timeZone.id) {
      enable(ctx, true, times)
      return MorningStart.SKIP
    }
    if (generation != state.getLong("generation", 0)) return MorningStart.SKIP
    val plan = MorningPlan(now, times)
    val due = plan.latestDue()
    val completed = state.getString("completedSlot", null)
    if (slot > due.slot) return MorningStart.RETRY
    if (completed != null && slot <= completed) {
      enqueue(ctx, plan.next(completed), generation)
      return MorningStart.SKIP
    }
    if (slot < due.slot) {
      enqueue(ctx, due, generation)
      return MorningStart.SKIP
    }
    enqueue(ctx, plan.next(slot), generation)
    check(state.edit().putLong("started", System.currentTimeMillis()).commit())
    return MorningStart.RUN
  }

  @Synchronized fun complete(ctx: Context, slot: String, generation: Long) {
    val state = prefs(ctx)
    if (generation == state.getLong("generation", 0) && slot > (state.getString("completedSlot", null) ?: ""))
      check(state.edit().putString("completedSlot", slot).commit())
  }

  fun jobs(ctx: Context) = WorkManager.getInstance(ctx).getWorkInfosByTag(TAG).get().filter { !it.state.isFinished }

  fun timing(ctx: Context): Map<String, Any> {
    val jobs = jobs(ctx)
    return mapOf("lastStart" to prefs(ctx).getLong("started", 0), "running" to jobs.any { it.state == WorkInfo.State.RUNNING },
      "nextAt" to (jobs.filter { it.state == WorkInfo.State.ENQUEUED }.minOfOrNull { it.nextScheduleTimeMillis } ?: 0L))
  }
}

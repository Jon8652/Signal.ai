package app.signal.refresh

import android.content.Context
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class DailyRefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  override suspend fun doWork(): Result {
    val day = inputData.getString("day")
    val morning = inputData.getString("morningDay")
    val generation = inputData.getLong("generation", 0)
    if (morning != null) {
      when (withContext(Dispatchers.IO) { MorningRefresh.begin(applicationContext, morning, generation) }) {
        MorningStart.SKIP -> return Result.success()
        MorningStart.RETRY -> return Result.retry()
        MorningStart.RUN -> Unit
      }
    }
    if (day != null) {
      // Each session schedules its successor independently of this session's data or JS runtime.
      withContext(Dispatchers.IO) { CloseNotification.schedule(applicationContext, day) }
      if (UsMarketCalendar.latest(System.currentTimeMillis()).day < day) return Result.retry()
      if (!CloseNotification.due(applicationContext, day)) return Result.success()
    }
    val token = UUID.randomUUID().toString()
    val finished = CompletableDeferred<Boolean>()
    active[token] = finished
    var react: ReactContext? = null
    val succeeded = try {
      withTimeoutOrNull(TIME_LIMIT_MS) {
        withContext(Dispatchers.Main.immediate) {
          // Share the UI's runtime, even if the user opens Signal during a cold background start.
          val context = getReactContext()
          react = context
          val data = Arguments.createMap().apply {
            putString("token", token)
            if (day != null) putString("day", day)
          }
          HeadlessJsTaskContext.getInstance(context).startTask(
            HeadlessJsTaskConfig(if (day != null) CloseNotification.TASK else "signal.daily-refresh", data, TIME_LIMIT_MS, true)
          )
        }
        finished.await()
      } == true
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (error: Exception) {
      Log.w("SignalDailyRefresh", "Unable to run the daily refresh", error)
      false
    } finally {
      active.remove(token)
      if (!finished.isCompleted) {
        withContext(NonCancellable + Dispatchers.Main.immediate) {
          react?.takeIf { it.hasActiveReactInstance() }?.emitDeviceEvent("SignalDailyRefreshStopped", token)
        }
      }
    }
    if (morning != null) {
      if (!succeeded) return Result.retry()
      withContext(Dispatchers.IO) { MorningRefresh.complete(applicationContext, morning, generation) }
      return Result.success()
    }
    return if (succeeded || runAttemptCount >= (if (day == null) 1 else 3)) Result.success() else Result.retry()
  }

  // This app uses RN's bridge architecture (newArchEnabled=false). All access to the
  // ReactInstanceManager and listener above takes place on the Android main looper.
  @Suppress("DEPRECATION")
  private suspend fun getReactContext(): ReactContext {
    val manager = (applicationContext as ReactApplication).reactNativeHost.reactInstanceManager
    manager.currentReactContext?.let { return it }
    val ready = CompletableDeferred<ReactContext>()
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) { ready.complete(context) }
    }
    manager.addReactInstanceEventListener(listener)
    try {
      manager.createReactContextInBackground()
      return ready.await()
    } finally {
      manager.removeReactInstanceEventListener(listener)
    }
  }

  companion object {
    private const val TIME_LIMIT_MS = 6L * 60 * 1000
    private val active = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()

    fun isActiveRun(token: String): Boolean = active[token]?.isActive == true
    fun finishRun(token: String, success: Boolean) { active[token]?.complete(success) }
  }
}

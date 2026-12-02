package app.signal.refresh

import android.app.ActivityManager
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDoneException
import android.os.Build
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.blob.BlobModule
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class DailyRefreshModule : Module() {
  private var pendingCloseDay: String? = null
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("SignalDailyRefresh")

    AsyncFunction("isFirstInstall") {
      @Suppress("DEPRECATION")
      val info = context.packageManager.getPackageInfo(context.packageName, 0)
      info.firstInstallTime > 0 && info.firstInstallTime == info.lastUpdateTime
    }

    OnNewIntent { intent ->
      intent.getStringExtra(CloseNotification.EXTRA)?.let { day ->
        pendingCloseDay = day
        intent.removeExtra(CloseNotification.EXTRA)
        (appContext.reactContext as? ReactContext)?.emitDeviceEvent("SignalCloseOpened", null)
      }
    }
    Function("takeCloseOpen") {
      val intent = appContext.currentActivity?.intent
      val day = pendingCloseDay ?: intent?.getStringExtra(CloseNotification.EXTRA)
      intent?.removeExtra(CloseNotification.EXTRA)
      pendingCloseDay = null
      day
    }
    Function("canNotify") { CloseNotification.allowed(context) }
    AsyncFunction("setCloseEnabled") Coroutine { enabled: Boolean ->
      withContext(Dispatchers.IO) { CloseNotification.enable(context, enabled) }
    }
    Function("lastCloseSession") {
      val session = UsMarketCalendar.latest(System.currentTimeMillis())
      mapOf("day" to session.day, "previous" to session.previous, "closeAt" to session.closeAt)
    }
    Function("showCloseNotification") { token: String, day: String, body: String ->
      DailyRefreshWorker.isActiveRun(token) && CloseNotification.show(context, day, body)
    }

    AsyncFunction("setEnabled") Coroutine { enabled: Boolean ->
      withContext(Dispatchers.IO) {
        val work = WorkManager.getInstance(context)
        val change = if (enabled) {
          val request = PeriodicWorkRequestBuilder<DailyRefreshWorker>(24, TimeUnit.HOURS)
            .setInitialDelay(nextMorningDelay(), TimeUnit.MILLISECONDS)
            .setConstraints(Constraints.Builder()
              .setRequiredNetworkType(NetworkType.CONNECTED)
              .setRequiresBatteryNotLow(true)
              .build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.MINUTES)
            .build()
          work.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        } else {
          work.cancelUniqueWork(WORK_NAME)
        }
        change.result.get()
        Unit
      }
    }

    AsyncFunction("getSchedule") Coroutine { ->
      withContext(Dispatchers.IO) {
        val work = WorkManager.getInstance(context).getWorkInfosForUniqueWork(WORK_NAME).get()
        val activity = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        when {
          work.none { !it.state.isFinished } -> "off"
          Build.VERSION.SDK_INT >= 28 && activity.isBackgroundRestricted -> "restricted"
          else -> "scheduled"
        }
      }
    }

    Function("isRunActive") { token: String -> DailyRefreshWorker.isActiveRun(token) }
    AsyncFunction("extractQuotePage") Coroutine { blobId: String, offset: Int, size: Int ->
      withContext(Dispatchers.Default) {
        // RN's fetch has already buffered this response in its native Blob store.
        // Decode and scan it here so the full page never enters the JS heap.
        if (size !in 0..20_000_000) return@withContext ""
        val blobs = (appContext.reactContext as? ReactContext)?.getNativeModule(BlobModule::class.java)
        val bytes = requireNotNull(blobs?.resolve(blobId, offset, size)) { "Quote response expired" }
        QuotePage.extract(bytes.toString(Charsets.UTF_8))
      }
    }
    AsyncFunction("readLegacySnapshot") Coroutine { ->
      withContext(Dispatchers.IO) {
        val file = context.getDatabasePath("RKStorage")
        if (!file.isFile) return@withContext null
        // A scalar SQLiteStatement reads the one text value without a CursorWindow.
        // A single SELECT also gives a consistent snapshot if another connection writes.
        SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
          db.compileStatement("SELECT value FROM catalystLocalStorage WHERE key = ?").use { query ->
            query.bindString(1, "@signal/personal-v1/snapshot")
            try { query.simpleQueryForString() } catch (_: SQLiteDoneException) { null }
          }
        }
      }
    }
    Function("finishRun") { token: String, succeeded: Boolean ->
      DailyRefreshWorker.finishRun(token, succeeded)
    }
  }

  companion object {
    private const val WORK_NAME = "signal.daily-refresh"
  }
}

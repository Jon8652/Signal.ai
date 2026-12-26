package app.signal.refresh

import android.app.ActivityManager
import android.app.TimePickerDialog
import android.text.format.DateFormat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDoneException
import android.os.Build
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.blob.BlobModule
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class DailyRefreshModule : Module() {
  private var networkListener: ConnectivityManager.NetworkCallback? = null
  private var pendingCloseDay: String? = null
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("SignalDailyRefresh")
    Events("connectionRestored")
    OnStartObserving("connectionRestored") {
      val manager = context.getSystemService(ConnectivityManager::class.java)
      val callback = object : ConnectivityManager.NetworkCallback() {
        private var online = manager.getNetworkCapabilities(manager.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        override fun onLost(network: Network) { online = false }
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
          val validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
          if (validated && !online) sendEvent("connectionRestored")
          online = validated
        }
      }
      networkListener = callback
      manager.registerDefaultNetworkCallback(callback)
    }
    OnStopObserving("connectionRestored") {
      networkListener?.let { context.getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) }
      networkListener = null
    }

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
    Function("coreCloseMinute") { day: String -> UsMarketCalendar.closeMinute(day) }
    Function("lastCloseSession") {
      val session = UsMarketCalendar.latest(System.currentTimeMillis())
      mapOf("day" to session.day, "previous" to session.previous, "closeAt" to session.closeAt)
    }
    Function("showCloseNotification") { token: String, day: String, body: String ->
      DailyRefreshWorker.isActiveRun(token) && CloseNotification.show(context, day, body)
    }

    AsyncFunction("pickRefreshTime") { minute: Int, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) promise.resolve(null)
      else {
        val picker = TimePickerDialog(activity, { _, hour, min -> promise.resolve(hour * 60 + min) },
          minute / 60, minute % 60, DateFormat.is24HourFormat(activity))
        picker.setOnCancelListener { promise.resolve(null) }
        picker.show()
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setEnabled") Coroutine { enabled: Boolean, minutes: List<Int> ->
      withContext(Dispatchers.IO) {
        MorningRefresh.enable(context, enabled, minutes)
        Unit
      }
    }

    AsyncFunction("getSchedule") Coroutine { ->
      withContext(Dispatchers.IO) {
        val work = MorningRefresh.jobs(context)
        val activity = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        when {
          work.isEmpty() -> "off"
          Build.VERSION.SDK_INT >= 28 && activity.isBackgroundRestricted -> "restricted"
          else -> "scheduled"
        }
      }
    }

    Function("isRunActive") { token: String -> DailyRefreshWorker.isActiveRun(token) }
    AsyncFunction("queueNewsContinuation") Coroutine { requestedAt: Double ->
      withContext(Dispatchers.IO) {
        DailyRefreshWorker.enqueueNews(context, requestedAt.toLong())
      }
    }
    AsyncFunction("getMorningTiming") Coroutine { ->
      withContext(Dispatchers.IO) { MorningRefresh.timing(context) }
    }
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

}

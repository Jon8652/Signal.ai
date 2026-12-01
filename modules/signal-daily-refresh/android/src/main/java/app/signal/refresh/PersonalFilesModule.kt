package app.signal.refresh

import android.app.Activity
import android.content.Intent
import android.net.Uri
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.blob.BlobModule
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class PersonalFilesModule : Module() {
  private var pending: Promise? = null
  override fun definition() = ModuleDefinition {
    Name("SignalPersonalFiles")
    AsyncFunction("releasePdfText") Coroutine { id: String, offset: Int, size: Int ->
      withContext(Dispatchers.IO) {
        require(size in 1..12_000_000) { "This release exceeds the PDF reading limit." }
        val context = requireNotNull(appContext.reactContext as? ReactContext)
        val bytes = requireNotNull(context.getNativeModule(BlobModule::class.java)?.resolve(id, offset, size))
        PDFBoxResourceLoader.init(context.applicationContext)
        PDDocument.load(bytes).use { document ->
          PDFTextStripper().apply { endPage = 16; sortByPosition = true }.getText(document).take(80000)
        }
      }
    }
    AsyncFunction("chooseDocument") { create: Boolean, name: String, promise: Promise ->
      val activity = appContext.currentActivity
      if (pending != null || activity == null) {
        promise.reject("E_PICKER", "Return to Signal.ai and try again.", null)
      } else {
        val intent = Intent(if (create) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = if (create) "application/octet-stream" else "*/*"
          if (create) putExtra(Intent.EXTRA_TITLE, name)
        }
        pending = promise
        try { activity.startActivityForResult(intent, 60391) }
        catch (e: Exception) { pending = null; promise.reject("E_PICKER", "Could not open the file picker.", e) }
      }
    }.runOnQueue(Queues.MAIN)
    OnActivityResult { _, result ->
      if (result.requestCode == 60391) {
        val promise = pending
        pending = null
        promise?.resolve(if (result.resultCode == Activity.RESULT_OK) result.data?.data?.toString() else null)
      }
    }
    OnDestroy { pending?.reject("E_CANCELLED", "File selection interrupted.", null); pending = null }
    AsyncFunction("writeBackup") Coroutine { uri: String, plain: String, password: String ->
      withContext(Dispatchers.IO) {
        val encrypted = BackupCipher.seal(plain, password)
        val resolver = requireNotNull(appContext.reactContext).contentResolver
        requireNotNull(resolver.openOutputStream(Uri.parse(uri), "wt")).use { it.write(encrypted) }
      }
    }
    AsyncFunction("readBackup") Coroutine { uri: String, password: String ->
      withContext(Dispatchers.IO) {
        val resolver = requireNotNull(appContext.reactContext).contentResolver
        requireNotNull(resolver.openInputStream(Uri.parse(uri))).use { BackupCipher.open(it, password) }
      }
    }
  }
}

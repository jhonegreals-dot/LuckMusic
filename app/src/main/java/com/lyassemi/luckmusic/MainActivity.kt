package com.lyassemi.luckmusic

import android.Manifest
import android.content.ComponentName
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import org.json.JSONArray
import org.json.JSONObject
import com.google.common.util.concurrent.ListenableFuture

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private var controller: MediaController? = null
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var pendingQueue: Pair<String, Int>? = null
    private var shuffleEnabled = false
    private var repeatModeValue = Player.REPEAT_MODE_OFF
    private val handler = Handler(Looper.getMainLooper())
    private val requestAudio = 7101
    private var pageReady = false

    private val progressTask = object : Runnable {
        override fun run() {
            sendProgress()
            handler.postDelayed(this, 500)
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = sendPlaybackState()
        override fun onIsPlayingChanged(isPlaying: Boolean) = sendPlaybackState()
        override fun onPlaybackStateChanged(playbackState: Int) = sendPlaybackState()
        override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) = sendPlaybackState()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = android.graphics.Color.rgb(11, 10, 14)
        window.navigationBarColor = android.graphics.Color.rgb(11, 10, 14)
        webView = WebView(this)
        setContentView(webView)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = true
        webView.settings.allowContentAccess = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                pageReady = true
                connectController()
                sendPlaybackState()
            }
        }
        webView.addJavascriptInterface(AndroidMusicBridge(), "AndroidMusic")
        webView.loadUrl("file:///android_asset/index.html")
        handler.post(progressTask)
    }

    private fun connectController() {
        if (controller != null || controllerFuture != null) return
        val token = SessionToken(this, ComponentName(this, PlaybackService::class.java))
        val future = MediaController.Builder(this, token).buildAsync()
        controllerFuture = future
        future.addListener({
            try {
                controller = future.get().also {
                    it.addListener(playerListener)
                    it.shuffleModeEnabled = shuffleEnabled
                    it.repeatMode = repeatModeValue
                }
                pendingQueue?.let { applyQueue(it.first, it.second) }
                pendingQueue = null
                sendPlaybackState()
            } catch (e: Exception) {
                android.util.Log.e("LuckMusic", "Unable to connect media controller", e)
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun applyQueue(raw: String, startIndex: Int) {
        val player = controller ?: return
        try {
            val array = JSONArray(raw)
            val items = ArrayList<MediaItem>(array.length())
            for (i in 0 until array.length()) {
                val item = array.getJSONObject(i)
                val uri = Uri.parse(item.getString("uri"))
                val metadataBuilder = MediaMetadata.Builder()
                    .setTitle(item.optString("title", "أغنية بدون عنوان"))
                    .setArtist(item.optString("artist", "فنان غير معروف"))
                    .setAlbumTitle(item.optString("album", ""))
                    .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                val art = item.optString("artUri", "")
                if (art.isNotBlank()) metadataBuilder.setArtworkUri(Uri.parse(art))
                items.add(
                    MediaItem.Builder()
                        .setMediaId(item.optString("id", i.toString()))
                        .setUri(uri)
                        .setMediaMetadata(metadataBuilder.build())
                        .build()
                )
            }
            if (items.isEmpty()) return
            val safeIndex = startIndex.coerceIn(0, items.lastIndex)
            player.setMediaItems(items, safeIndex, 0L)
            player.shuffleModeEnabled = shuffleEnabled
            player.repeatMode = repeatModeValue
            player.prepare()
            player.play()
        } catch (e: Exception) {
            android.util.Log.e("LuckMusic", "Invalid native playback queue", e)
            runOnUiThread { evaluateJs("window.showNativeError && window.showNativeError('تعذر تشغيل قائمة الأغاني.');") }
        }
    }

    private fun evaluateJs(script: String) {
        if (::webView.isInitialized && pageReady) webView.post { webView.evaluateJavascript(script, null) }
    }

    private fun sendPlaybackState() {
        val p = controller ?: return
        val item = p.currentMediaItem
        val metadata = item?.mediaMetadata
        val state = JSONObject().apply {
            put("mediaId", item?.mediaId ?: "")
            put("title", metadata?.title?.toString() ?: "")
            put("artist", metadata?.artist?.toString() ?: "")
            put("isPlaying", p.isPlaying)
            put("playbackState", p.playbackState)
        }
        evaluateJs("window.onNativePlaybackState && window.onNativePlaybackState(${JSONObject.quote(state.toString())});")
        sendProgress()
    }

    private fun sendProgress() {
        val p = controller ?: return
        val duration = p.duration.takeIf { it > 0 } ?: 0L
        val position = p.currentPosition.coerceAtLeast(0L)
        evaluateJs("window.onNativePlaybackProgress && window.onNativePlaybackProgress($position,$duration,${p.isPlaying});")
    }

    private fun hasAudioPermission(): Boolean {
        val permission = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun requestAudioPermission() {
        val permission = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
        if (!hasAudioPermission()) requestPermissions(arrayOf(permission), requestAudio)
    }

    private fun getAllSongsJson(): String {
        if (!hasAudioPermission()) return JSONArray().toString()
        val output = JSONArray()
        val collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.IS_MUSIC
        )
        val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0"
        val sort = "${MediaStore.Audio.Media.TITLE} COLLATE NOCASE ASC"
        var cursor: Cursor? = null
        try {
            cursor = contentResolver.query(collection, projection, selection, null, sort)
            cursor?.use { c ->
                val idCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                val nameCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
                val titleCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
                val artistCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
                val albumCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
                val durationCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
                val sizeCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
                val mimeCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
                val albumIdCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID)
                while (c.moveToNext()) {
                    val id = c.getLong(idCol)
                    val albumId = c.getLong(albumIdCol)
                    val uri = Uri.withAppendedPath(collection, id.toString())
                    val artwork = if (albumId > 0) Uri.parse("content://media/external/audio/albumart/$albumId").toString() else ""
                    output.put(JSONObject().apply {
                        put("id", id.toString())
                        put("fileName", c.getString(nameCol) ?: "")
                        put("name", c.getString(titleCol) ?: c.getString(nameCol) ?: "أغنية بدون عنوان")
                        put("artist", c.getString(artistCol) ?: "فنان غير معروف")
                        put("album", c.getString(albumCol) ?: "")
                        put("durationMs", c.getLong(durationCol))
                        put("size", c.getLong(sizeCol))
                        put("mimeType", c.getString(mimeCol) ?: "audio/*")
                        put("uri", uri.toString())
                        put("artUri", artwork)
                    })
                }
            }
        } catch (e: Exception) {
            android.util.Log.e("LuckMusic", "MediaStore query failed", e)
            return JSONObject().put("error", e.message ?: "MediaStore query failed").toString()
        }
        return output.toString()
    }

    inner class AndroidMusicBridge {
        @JavascriptInterface fun hasAudioPermission(): Boolean = this@MainActivity.hasAudioPermission()
        @JavascriptInterface fun requestAudioPermission() { runOnUiThread { this@MainActivity.requestAudioPermission() } }
        @JavascriptInterface fun getAllSongs(): String = getAllSongsJson()
        @JavascriptInterface fun playQueue(queueJson: String, startIndex: Int) {
            runOnUiThread {
                connectController()
                if (controller == null) pendingQueue = queueJson to startIndex else applyQueue(queueJson, startIndex)
            }
        }
        @JavascriptInterface fun togglePlay() { runOnUiThread { controller?.let { if (it.isPlaying) it.pause() else it.play() } } }
        @JavascriptInterface fun pausePlayback() { runOnUiThread { controller?.pause() } }
        @JavascriptInterface fun stopPlayback() {
            runOnUiThread {
                controller?.let {
                    it.stop()
                    it.clearMediaItems()
                }
            }
        }
        @JavascriptInterface fun setAutoNext(enabled: Boolean) {
            runOnUiThread { PlaybackService.setAutoAdvance(enabled) }
        }
        @JavascriptInterface fun next() { runOnUiThread { controller?.seekToNextMediaItem() } }
        @JavascriptInterface fun previous() { runOnUiThread { controller?.seekToPreviousMediaItem() } }
        @JavascriptInterface fun seekToMs(position: Long) { runOnUiThread { controller?.seekTo(position.coerceAtLeast(0L)) } }
        @JavascriptInterface fun setVolume(volume: Double) { runOnUiThread { controller?.volume = volume.toFloat().coerceIn(0f, 1f) } }
        @JavascriptInterface fun setShuffle(enabled: Boolean) {
            runOnUiThread { shuffleEnabled = enabled; controller?.shuffleModeEnabled = enabled }
        }
        @JavascriptInterface fun setRepeatMode(mode: String) {
            runOnUiThread {
                repeatModeValue = when (mode) {
                    "all" -> Player.REPEAT_MODE_ALL
                    "one" -> Player.REPEAT_MODE_ONE
                    else -> Player.REPEAT_MODE_OFF
                }
                controller?.repeatMode = repeatModeValue
            }
        }
        @JavascriptInterface fun getCurrentState(): String {
            val p = controller ?: return "{}"
            val item = p.currentMediaItem ?: return "{}"
            return JSONObject().apply {
                put("mediaId", item.mediaId)
                put("title", item.mediaMetadata.title?.toString() ?: "")
                put("artist", item.mediaMetadata.artist?.toString() ?: "")
                put("isPlaying", p.isPlaying)
                put("playbackState", p.playbackState)
            }.toString()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == requestAudio) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            evaluateJs("window.onNativeAudioPermissionResult && window.onNativeAudioPermissionResult($granted);")
        }
    }

    override fun onResume() {
        super.onResume()
        sendPlaybackState()
    }

    override fun onDestroy() {
        handler.removeCallbacks(progressTask)
        controller?.removeListener(playerListener)
        controller?.release()
        controller = null
        super.onDestroy()
    }
}

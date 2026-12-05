package com.simppod.player

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.MobileAds

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var adContainer: FrameLayout
    private var adView: AdView? = null
    private var adLoaded = false

    private val prefs by lazy { getSharedPreferences("simppod_prefs", MODE_PRIVATE) }
    private var isBackgroundPlaying = false
    private var notifAsked = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.parseColor("#09090D")
        window.navigationBarColor = Color.parseColor("#09090D")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#09090D"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#09090D"))
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }

        adContainer = FrameLayout(this).apply {
            visibility = View.GONE
            setBackgroundColor(Color.parseColor("#111116"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        root.addView(webView)
        root.addView(adContainer)
        setContentView(root)

        MobileAds.initialize(this) {}

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            allowFileAccess = false
            userAgentString = "$userAgentString SimpPodAndroid/${BuildConfig.VERSION_NAME}"
        }

        webView.addJavascriptInterface(AndroidBridge(), "SimpPodAndroid")
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val host = uri.host.orEmpty()
                val currentHost = Uri.parse(getServerUrl()).host.orEmpty()
                if (host == currentHost || host == "127.0.0.1" || host.startsWith("192.168.") || host.startsWith("10.")) {
                    return false
                }
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                return true
            }
        }

        webView.setDownloadListener(DownloadListener { url, _, _, _, _ ->
            if (!url.isNullOrBlank()) {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val deepLinkUrl = intent?.data?.toString()
        webView.loadUrl(deepLinkUrl ?: getServerUrl())
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val link = intent.data?.toString()
        if (!link.isNullOrBlank()) {
            webView.loadUrl(link)
        }
    }

    private fun getServerUrl(): String {
        return prefs.getString("server_url", null)?.takeIf { it.isNotBlank() }
            ?: BuildConfig.DEFAULT_SERVER_URL
    }

    private fun ensureBroadcastBanner(show: Boolean) {
        runOnUiThread {
            if (show) {
                if (adView == null) {
                    adView = AdView(this).apply {
                        setAdSize(AdSize.BANNER)
                        adUnitId = BuildConfig.ADMOB_BANNER_ID
                    }
                    adContainer.addView(
                        adView,
                        FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.WRAP_CONTENT,
                            FrameLayout.LayoutParams.WRAP_CONTENT,
                            Gravity.CENTER,
                        ),
                    )
                }
                if (!adLoaded) {
                    adLoaded = true
                    adView?.loadAd(AdRequest.Builder().build())
                }
                adContainer.visibility = View.VISIBLE
            } else {
                adContainer.visibility = View.GONE
            }
        }
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun setBroadcastActive(active: Boolean) {
            ensureBroadcastBanner(active)
        }

        @JavascriptInterface
        fun setPlaybackActive(playing: Boolean, title: String?, artist: String?) {
            isBackgroundPlaying = playing
            runOnUiThread {
                try {
                    if (playing) {
                        if (!notifAsked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            notifAsked = true
                            if (ContextCompat.checkSelfPermission(
                                    this@MainActivity,
                                    Manifest.permission.POST_NOTIFICATIONS,
                                ) != PackageManager.PERMISSION_GRANTED
                            ) {
                                ActivityCompat.requestPermissions(
                                    this@MainActivity,
                                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                                    901,
                                )
                            }
                        }
                        val svcIntent = Intent(this@MainActivity, PlaybackService::class.java).apply {
                            action = PlaybackService.ACTION_UPDATE
                            putExtra(PlaybackService.EXTRA_TITLE, title ?: "SimpPod")
                            putExtra(PlaybackService.EXTRA_ARTIST, artist ?: "SimpPod")
                        }
                        ContextCompat.startForegroundService(this@MainActivity, svcIntent)
                    } else {
                        val stopIntent = Intent(this@MainActivity, PlaybackService::class.java).apply {
                            action = PlaybackService.ACTION_STOP
                        }
                        startService(stopIntent)
                    }
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun openServerConfig() {
            runOnUiThread {
                val input = EditText(this@MainActivity).apply {
                    setText(getServerUrl())
                    hint = "https://simppodmusicplayer.vercel.app/player or http://192.168.1.10:8000/player"
                    setSingleLine(true)
                }
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("SimpPod Server URL")
                    .setMessage("Use Cloud URL or your PC/Self-Hosted LAN URL for full audio playback:")
                    .setView(input)
                    .setPositiveButton("Connect") { _, _ ->
                        val nextUrl = input.text.toString().trim()
                        if (nextUrl.startsWith("http://") || nextUrl.startsWith("https://")) {
                            prefs.edit().putString("server_url", nextUrl).apply()
                            webView.loadUrl(nextUrl)
                        } else {
                            Toast.makeText(this@MainActivity, "Enter a valid http(s) URL", Toast.LENGTH_SHORT).show()
                        }
                    }
                    .setNeutralButton("Reset Default") { _, _ ->
                        prefs.edit().remove("server_url").apply()
                        webView.loadUrl(BuildConfig.DEFAULT_SERVER_URL)
                    }
                    .setNegativeButton("Cancel", null)
                    .show()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        webView.resumeTimers()
    }

    override fun onDestroy() {
        try {
            if (!isBackgroundPlaying) {
                stopService(Intent(this, PlaybackService::class.java))
            }
        } catch (_: Exception) {
        }
        adView?.destroy()
        super.onDestroy()
    }
}

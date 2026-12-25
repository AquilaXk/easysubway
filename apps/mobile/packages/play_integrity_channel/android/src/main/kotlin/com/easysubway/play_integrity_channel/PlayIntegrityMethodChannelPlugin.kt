package com.easysubway.play_integrity_channel

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityManager
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

class PlayIntegrityMethodChannelPlugin : FlutterPlugin {
    private var channel: MethodChannel? = null
    private var handler: RequestHandler? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        handler = RequestHandler(
            integrityClient = AndroidIntegrityClient(binding.applicationContext),
            timeoutScheduler = MainLooperTimeoutScheduler(),
        )
        channel = MethodChannel(binding.binaryMessenger, channelName).also { channel ->
            channel.setMethodCallHandler(handler)
        }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        handler?.detach()
        handler = null
        channel?.setMethodCallHandler(null)
        channel = null
    }

    internal interface TokenProviderHandle {
        fun requestToken(
            requestHash: String,
            onSuccess: (String) -> Unit,
            onFailure: () -> Unit,
        )
    }

    internal interface IntegrityClient {
        fun prepareProvider(
            cloudProjectNumber: Long,
            onSuccess: (TokenProviderHandle) -> Unit,
            onFailure: () -> Unit,
        )
    }

    internal fun interface Cancellable {
        fun cancel()
    }

    internal interface TimeoutScheduler {
        fun schedule(delayMillis: Long, action: Runnable): Cancellable
    }

    private class AndroidIntegrityClient(private val context: Context) : IntegrityClient {
        override fun prepareProvider(
            cloudProjectNumber: Long,
            onSuccess: (TokenProviderHandle) -> Unit,
            onFailure: () -> Unit,
        ) {
            IntegrityManagerFactory.createStandard(context).prepareIntegrityToken(
                StandardIntegrityManager.PrepareIntegrityTokenRequest.builder()
                    .setCloudProjectNumber(cloudProjectNumber)
                    .build(),
            ).addOnSuccessListener { prepared ->
                onSuccess(
                    object : TokenProviderHandle {
                        override fun requestToken(
                            requestHash: String,
                            onSuccess: (String) -> Unit,
                            onFailure: () -> Unit,
                        ) {
                            prepared.request(
                                StandardIntegrityManager.StandardIntegrityTokenRequest.builder()
                                    .setRequestHash(requestHash)
                                    .build(),
                            ).addOnSuccessListener { response ->
                                onSuccess(response.token())
                            }.addOnFailureListener {
                                onFailure()
                            }
                        }
                    },
                )
            }.addOnFailureListener {
                onFailure()
            }
        }
    }

    private class MainLooperTimeoutScheduler : TimeoutScheduler {
        private val mainHandler = Handler(Looper.getMainLooper())

        override fun schedule(delayMillis: Long, action: Runnable): Cancellable {
            mainHandler.postDelayed(action, delayMillis)
            return Cancellable { mainHandler.removeCallbacks(action) }
        }
    }

    internal class RequestHandler(
        private val integrityClient: IntegrityClient,
        private val timeoutScheduler: TimeoutScheduler,
        // Heuristic safety bound: prevents Play Services binder stalls from wedging Play Integrity permanently.
        private val requestTimeoutMillis: Long = defaultRequestTimeoutMillis,
        // Heuristic queue bound: bounds concurrent caller memory under burst traffic.
        private val maxQueuedRequests: Int = defaultMaxQueuedRequests,
    ) : MethodChannel.MethodCallHandler {
        private class PendingRequest(
            val projectNumber: Long,
            val requestHash: String,
            val results: MutableList<MethodChannel.Result>,
        )

        private var activeRequest: PendingRequest? = null
        private var activeTimeout: Cancellable? = null
        private val queuedRequests = ArrayDeque<PendingRequest>()
        private var provider: TokenProviderHandle? = null
        private var projectNumber: Long? = null
        private var detached = false

        override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
            if (detached) {
                result.error("integrityUnavailable", "Play Integrity engine is detached", null)
                return
            }
            if (call.method != "requestToken") return result.notImplemented()
            val hash = call.argument<String>("requestHash")
            val project = call.argument<String>("cloudProjectNumber")?.toLongOrNull()
            if (hash == null || !hash.matches(requestHashPattern) || project == null || project <= 0) {
                result.error("integrityUnavailable", "invalid integrity request", null)
                return
            }

            val current = activeRequest
            if (current != null) {
                if (current.projectNumber == project && current.requestHash == hash) {
                    current.results.add(result)
                    return
                }
                val matchingQueued = queuedRequests.firstOrNull {
                    it.projectNumber == project && it.requestHash == hash
                }
                if (matchingQueued != null) {
                    matchingQueued.results.add(result)
                    return
                }
                if (queuedRequests.size >= maxQueuedRequests) {
                    result.error("integrityUnavailable", "Play Integrity request queue is full", null)
                    return
                }
                queuedRequests.addLast(PendingRequest(project, hash, mutableListOf(result)))
                return
            }

            start(PendingRequest(project, hash, mutableListOf(result)))
        }

        private fun start(request: PendingRequest) {
            activeRequest = request
            activeTimeout = timeoutScheduler.schedule(requestTimeoutMillis) {
                onTimeout(request)
            }
            val cached = provider
            if (cached != null && projectNumber == request.projectNumber) {
                executeTokenRequest(request, cached)
                return
            }
            integrityClient.prepareProvider(
                cloudProjectNumber = request.projectNumber,
                onSuccess = { prepared ->
                    if (detached || activeRequest !== request) return@prepareProvider
                    provider = prepared
                    projectNumber = request.projectNumber
                    executeTokenRequest(request, prepared)
                },
                onFailure = {
                    if (detached || activeRequest !== request) return@prepareProvider
                    completeFailure(request, "Play Integrity token is unavailable")
                },
            )
        }

        private fun executeTokenRequest(request: PendingRequest, handle: TokenProviderHandle) {
            handle.requestToken(
                requestHash = request.requestHash,
                onSuccess = { token ->
                    if (detached || activeRequest !== request) return@requestToken
                    completeSuccess(request, token)
                },
                onFailure = {
                    if (detached || activeRequest !== request) return@requestToken
                    provider = null
                    projectNumber = null
                    completeFailure(request, "Play Integrity token is unavailable")
                },
            )
        }

        private fun onTimeout(request: PendingRequest) {
            if (detached || activeRequest !== request) return
            provider = null
            projectNumber = null
            completeFailure(request, "Play Integrity request timed out")
        }

        private fun completeSuccess(request: PendingRequest, token: String) {
            clearActiveState()
            for (result in request.results) {
                result.success(token)
            }
            drainNext()
        }

        private fun completeFailure(request: PendingRequest, message: String) {
            clearActiveState()
            for (result in request.results) {
                result.error("integrityUnavailable", message, null)
            }
            drainNext()
        }

        private fun clearActiveState() {
            activeTimeout?.cancel()
            activeTimeout = null
            activeRequest = null
        }

        private fun drainNext() {
            if (detached || activeRequest != null) return
            val next = queuedRequests.removeFirstOrNull() ?: return
            start(next)
        }

        fun detach() {
            detached = true
            val pendingResults = mutableListOf<MethodChannel.Result>()
            activeRequest?.let { pendingResults.addAll(it.results) }
            for (queued in queuedRequests) {
                pendingResults.addAll(queued.results)
            }
            clearActiveState()
            queuedRequests.clear()
            provider = null
            projectNumber = null
            for (result in pendingResults) {
                result.error("integrityUnavailable", "Play Integrity engine is detached", null)
            }
        }
    }

    internal companion object {
        const val channelName = "com.easysubway.easysubway_mobile/play_integrity"
        const val defaultRequestTimeoutMillis = 15_000L
        const val defaultMaxQueuedRequests = 16
        val requestHashPattern = Regex("^[A-Za-z0-9_-]{43}$")
    }
}

package com.easysubway.play_integrity_channel

import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayIntegrityMethodChannelPluginTest {
    private val validHashA = "A".repeat(43)
    private val validHashB = "B".repeat(43)
    private val validHashC = "C".repeat(43)

    private class RecordingResult : MethodChannel.Result {
        val successes = mutableListOf<Any?>()
        val errors = mutableListOf<Pair<String, String?>>()
        var notImplementedCount = 0

        override fun success(result: Any?) {
            successes.add(result)
        }

        override fun error(errorCode: String, errorMessage: String?, errorDetails: Any?) {
            errors.add(errorCode to errorMessage)
        }

        override fun notImplemented() {
            notImplementedCount++
        }
    }

    private class FakeTimeoutScheduler : PlayIntegrityMethodChannelPlugin.TimeoutScheduler {
        class ScheduledTask(val delayMillis: Long, val action: Runnable) {
            var cancelled = false
        }

        val tasks = mutableListOf<ScheduledTask>()

        override fun schedule(
            delayMillis: Long,
            action: Runnable,
        ): PlayIntegrityMethodChannelPlugin.Cancellable {
            val task = ScheduledTask(delayMillis, action)
            tasks.add(task)
            return PlayIntegrityMethodChannelPlugin.Cancellable { task.cancelled = true }
        }

        fun fireLatest() {
            val task = tasks.last()
            if (!task.cancelled) {
                task.action.run()
            }
        }
    }

    private class FakeIntegrityClient : PlayIntegrityMethodChannelPlugin.IntegrityClient {
        class PrepareCall(
            val cloudProjectNumber: Long,
            val onSuccess: (PlayIntegrityMethodChannelPlugin.TokenProviderHandle) -> Unit,
            val onFailure: () -> Unit,
        )

        class TokenCall(
            val requestHash: String,
            val onSuccess: (String) -> Unit,
            val onFailure: () -> Unit,
        )

        val prepareCalls = mutableListOf<PrepareCall>()
        val tokenCalls = mutableListOf<TokenCall>()

        override fun prepareProvider(
            cloudProjectNumber: Long,
            onSuccess: (PlayIntegrityMethodChannelPlugin.TokenProviderHandle) -> Unit,
            onFailure: () -> Unit,
        ) {
            prepareCalls.add(PrepareCall(cloudProjectNumber, onSuccess, onFailure))
        }

        fun createHandle(): PlayIntegrityMethodChannelPlugin.TokenProviderHandle {
            return object : PlayIntegrityMethodChannelPlugin.TokenProviderHandle {
                override fun requestToken(
                    requestHash: String,
                    onSuccess: (String) -> Unit,
                    onFailure: () -> Unit,
                ) {
                    tokenCalls.add(TokenCall(requestHash, onSuccess, onFailure))
                }
            }
        }
    }

    private fun requestTokenCall(hash: String, project: String = "123456"): MethodCall {
        return MethodCall(
            "requestToken",
            mapOf("requestHash" to hash, "cloudProjectNumber" to project),
        )
    }

    @Test
    fun coalescesConcurrentIdenticalRequestsIntoSinglePlayServicesCall() {
        val client = FakeIntegrityClient()
        val scheduler = FakeTimeoutScheduler()
        val handler = PlayIntegrityMethodChannelPlugin.RequestHandler(client, scheduler)
        val first = RecordingResult()
        val second = RecordingResult()

        handler.onMethodCall(requestTokenCall(validHashA), first)
        handler.onMethodCall(requestTokenCall(validHashA), second)

        assertEquals(1, client.prepareCalls.size)
        client.prepareCalls.single().onSuccess(client.createHandle())
        assertEquals(1, client.tokenCalls.size)

        client.tokenCalls.single().onSuccess("token-shared")

        assertEquals(listOf<Any?>("token-shared"), first.successes)
        assertEquals(listOf<Any?>("token-shared"), second.successes)
        assertTrue(scheduler.tasks.single().cancelled)
    }

    @Test
    fun queuesDistinctConcurrentRequestsAndReusesPreparedProvider() {
        val client = FakeIntegrityClient()
        val scheduler = FakeTimeoutScheduler()
        val handler = PlayIntegrityMethodChannelPlugin.RequestHandler(client, scheduler)
        val first = RecordingResult()
        val second = RecordingResult()
        val secondCoalesced = RecordingResult()

        handler.onMethodCall(requestTokenCall(validHashA), first)
        handler.onMethodCall(requestTokenCall(validHashB), second)
        handler.onMethodCall(requestTokenCall(validHashB), secondCoalesced)

        assertEquals(1, client.prepareCalls.size)
        client.prepareCalls.single().onSuccess(client.createHandle())
        assertEquals(1, client.tokenCalls.size)
        assertEquals(validHashA, client.tokenCalls[0].requestHash)

        client.tokenCalls[0].onSuccess("token-a")
        assertEquals(listOf<Any?>("token-a"), first.successes)
        assertEquals(1, client.prepareCalls.size)
        assertEquals(2, client.tokenCalls.size)
        assertEquals(validHashB, client.tokenCalls[1].requestHash)

        client.tokenCalls[1].onSuccess("token-b")
        assertEquals(listOf<Any?>("token-b"), second.successes)
        assertEquals(listOf<Any?>("token-b"), secondCoalesced.successes)
    }

    @Test
    fun timeoutResetsStalledPrepareAndDrainsNextQueuedRequestWithoutDoubleReply() {
        val client = FakeIntegrityClient()
        val scheduler = FakeTimeoutScheduler()
        val handler = PlayIntegrityMethodChannelPlugin.RequestHandler(
            integrityClient = client,
            timeoutScheduler = scheduler,
            requestTimeoutMillis = 5_000L,
        )
        val stalled = RecordingResult()
        val next = RecordingResult()

        handler.onMethodCall(requestTokenCall(validHashA), stalled)
        handler.onMethodCall(requestTokenCall(validHashB), next)

        assertEquals(1, client.prepareCalls.size)
        assertEquals(5_000L, scheduler.tasks.single().delayMillis)

        // Simulate Play Services stall triggering timeout.
        scheduler.fireLatest()

        assertEquals(listOf("integrityUnavailable" to "Play Integrity request timed out"), stalled.errors)
        assertEquals(2, client.prepareCalls.size)

        // Late callback from stalled call must be ignored completely.
        client.prepareCalls[0].onSuccess(client.createHandle())
        assertEquals(0, client.tokenCalls.size)
        assertEquals(1, stalled.errors.size)
        assertTrue(stalled.successes.isEmpty())

        // Second request proceeds normally on freshly prepared provider.
        client.prepareCalls[1].onSuccess(client.createHandle())
        assertEquals(1, client.tokenCalls.size)
        client.tokenCalls.single().onSuccess("token-after-recovery")
        assertEquals(listOf<Any?>("token-after-recovery"), next.successes)
    }

    @Test
    fun rejectsQueueOverflowAndInvalidRequestsFailClosed() {
        val client = FakeIntegrityClient()
        val scheduler = FakeTimeoutScheduler()
        val handler = PlayIntegrityMethodChannelPlugin.RequestHandler(
            integrityClient = client,
            timeoutScheduler = scheduler,
            maxQueuedRequests = 1,
        )
        val active = RecordingResult()
        val queued = RecordingResult()
        val overflow = RecordingResult()
        val invalid = RecordingResult()
        val unknown = RecordingResult()

        handler.onMethodCall(requestTokenCall(validHashA), active)
        handler.onMethodCall(requestTokenCall(validHashB), queued)
        handler.onMethodCall(requestTokenCall(validHashC), overflow)
        handler.onMethodCall(requestTokenCall("too-short"), invalid)
        handler.onMethodCall(MethodCall("otherMethod", null), unknown)

        assertEquals(listOf("integrityUnavailable" to "Play Integrity request queue is full"), overflow.errors)
        assertEquals(listOf("integrityUnavailable" to "invalid integrity request"), invalid.errors)
        assertEquals(1, unknown.notImplementedCount)
        assertFalse(scheduler.tasks.single().cancelled)
    }

    @Test
    fun detachFailsActiveAndQueuedResultsAndCancelsTimeout() {
        val client = FakeIntegrityClient()
        val scheduler = FakeTimeoutScheduler()
        val handler = PlayIntegrityMethodChannelPlugin.RequestHandler(client, scheduler)
        val active = RecordingResult()
        val queued = RecordingResult()
        val afterDetach = RecordingResult()

        handler.onMethodCall(requestTokenCall(validHashA), active)
        handler.onMethodCall(requestTokenCall(validHashB), queued)
        handler.detach()
        handler.onMethodCall(requestTokenCall(validHashC), afterDetach)

        assertTrue(scheduler.tasks.single().cancelled)
        assertEquals(listOf("integrityUnavailable" to "Play Integrity engine is detached"), active.errors)
        assertEquals(listOf("integrityUnavailable" to "Play Integrity engine is detached"), queued.errors)
        assertEquals(listOf("integrityUnavailable" to "Play Integrity engine is detached"), afterDetach.errors)

        // Late callback after detach must not crash or double-reply.
        client.prepareCalls.single().onFailure()
        assertEquals(1, active.errors.size)
    }
}

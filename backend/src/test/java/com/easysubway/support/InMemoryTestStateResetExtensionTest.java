package com.easysubway.support;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.admin.audit.adapter.out.persistence.InMemoryAdminAuditEventRepository;
import com.easysubway.admin.audit.domain.AdminAuditEvent;
import com.easysubway.admin.audit.domain.AdminAuditEventType;
import com.easysubway.admin.audit.domain.AdminAuditOutcome;
import com.easysubway.field.adapter.out.persistence.InMemoryFieldVerificationSessionRepository;
import com.easysubway.field.domain.FieldVerificationItem;
import com.easysubway.field.domain.FieldVerificationItemType;
import com.easysubway.field.domain.FieldVerificationSession;
import com.easysubway.field.domain.FieldVerificationStatus;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.support.GenericApplicationContext;

@DisplayName("인메모리 테스트 상태 복원 확장")
class InMemoryTestStateResetExtensionTest {

	@Test
	@DisplayName("초기 시드 데이터는 유지하고 테스트 중 추가·변경된 인메모리 상태와 시퀀스를 원복한다")
	void restoresSeededEntriesAndResetsMutatedStateAndSequences() {
		var auditRepository = new InMemoryAdminAuditEventRepository();
		var sessionRepository = new InMemoryFieldVerificationSessionRepository();
		var item = new FieldVerificationItem(
			"item-1",
			FieldVerificationItemType.ELEVATOR,
			"1번 출구 엘리베이터",
			FieldVerificationStatus.PLANNED,
			"점검 대상"
		);
		var seededSession = new FieldVerificationSession(
			"seed-session",
			"station-seed",
			"시드역",
			LocalDate.of(2026, 6, 17),
			"qa",
			FieldVerificationStatus.PLANNED,
			"초기 시드",
			List.of(item)
		);
		sessionRepository.save(seededSession);

		try (var context = new GenericApplicationContext()) {
			context.registerBean(InMemoryAdminAuditEventRepository.class, () -> auditRepository);
			context.registerBean(InMemoryFieldVerificationSessionRepository.class, () -> sessionRepository);
			context.refresh();

			// 첫 restore 호출이 초기 스냅샷을 캡처한다.
			InMemoryTestStateResetExtension.restore(context);

			auditRepository.save(new AdminAuditEvent(
				null, AdminAuditEventType.ADMIN_ACTION, "alice", null, "", "127.0.0.1",
				"ua", "TEST", "id-1", "CREATE", AdminAuditOutcome.SUCCESS, "ok",
				LocalDateTime.of(2026, 6, 17, 9, 0)));
			sessionRepository.save(new FieldVerificationSession(
				"extra-session",
				"station-extra",
				"추가역",
				LocalDate.of(2026, 6, 18),
				"qa",
				FieldVerificationStatus.IN_PROGRESS,
				"테스트 중 추가",
				List.of(item)
			));
			assertThat(auditRepository.findRecent(null, 10)).hasSize(1);
			assertThat(sessionRepository.listAll()).hasSize(2);

			// 복원 후 추가 데이터는 제거되고 초기 시드와 시퀀스(0)는 그대로 복구된다.
			InMemoryTestStateResetExtension.restore(context);

			assertThat(auditRepository.findRecent(null, 10)).isEmpty();
			assertThat(sessionRepository.listAll()).containsExactly(seededSession);

			auditRepository.save(new AdminAuditEvent(
				null, AdminAuditEventType.ADMIN_ACTION, "bob", null, "", "127.0.0.1",
				"ua", "TEST", "id-2", "CREATE", AdminAuditOutcome.SUCCESS, "ok",
				LocalDateTime.of(2026, 6, 17, 9, 1)));
			assertThat(auditRepository.findRecent(null, 10).getFirst().id()).isEqualTo(1L);
		}
	}
}

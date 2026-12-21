package com.easysubway.profile.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.profile.domain.MobilityProfile;
import com.easysubway.profile.domain.MobilityType;
import java.time.LocalDateTime;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("JDBC 이동 프로필 저장소")
class JdbcMobilityProfileRepositoryTest {

	private DataSource dataSource;
	private JdbcMobilityProfileRepository repository;

	@BeforeEach
	void setUp() {
		dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:mobility-profile;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		var jdbcTemplate = new JdbcTemplate(dataSource);
		jdbcTemplate.execute("DROP TABLE IF EXISTS mobility_profiles");
		jdbcTemplate.execute("""
			CREATE TABLE mobility_profiles (
				user_id VARCHAR(120) PRIMARY KEY,
				mobility_type VARCHAR(40) NOT NULL,
				avoid_stairs BOOLEAN NOT NULL,
				require_elevator BOOLEAN NOT NULL,
				allow_escalator BOOLEAN NOT NULL,
				minimize_transfers BOOLEAN NOT NULL,
				avoid_long_walks BOOLEAN NOT NULL,
				large_text BOOLEAN NOT NULL,
				high_contrast BOOLEAN NOT NULL,
				simple_view BOOLEAN NOT NULL,
				updated_at TIMESTAMP NOT NULL
			)
			""");
		repository = new JdbcMobilityProfileRepository(jdbcTemplate);
	}

	@Test
	@DisplayName("이동 프로필을 저장하고 사용자 식별자로 조회한다")
	void saveProfileAndLoadProfileByUserId() {
		var profile = profile("anonymous-user-1", MobilityType.SENIOR, true, false);

		repository.saveProfile(profile);

		assertThat(repository.loadProfile("anonymous-user-1")).contains(profile);
	}

	@Test
	@DisplayName("같은 사용자 이동 프로필은 마지막 저장 값으로 갱신한다")
	void saveProfileUpdatesExistingProfileForSameUser() {
		repository.saveProfile(profile("anonymous-user-1", MobilityType.SENIOR, true, false));
		var updatedProfile = profile("anonymous-user-1", MobilityType.WHEELCHAIR, true, true);

		repository.saveProfile(updatedProfile);

		assertThat(repository.loadProfile("anonymous-user-1")).contains(updatedProfile);
	}

	@Test
	@DisplayName("없는 사용자 이동 프로필은 빈 결과로 조회한다")
	void loadProfileReturnsEmptyWhenProfileDoesNotExist() {
		assertThat(repository.loadProfile("missing-user")).isEmpty();
	}

	@Test
	@DisplayName("사용자 데이터 삭제 요청은 이동 프로필을 제거한다")
	void deleteMobilityProfileRemovesProfileByUserId() {
		repository.saveProfile(profile("anonymous-user-1", MobilityType.STROLLER, true, true));

		boolean deleted = repository.deleteMobilityProfile("anonymous-user-1");
		boolean deletedAgain = repository.deleteMobilityProfile("anonymous-user-1");

		assertThat(deleted).isTrue();
		assertThat(deletedAgain).isFalse();
		assertThat(repository.loadProfile("anonymous-user-1")).isEmpty();
	}

	@Test
	@DisplayName("동시 최초 저장으로 INSERT가 중복 충돌하면 UPDATE로 최신 프로필에 수렴한다")
	void saveProfileConvergesWhenConcurrentInsertCollides() {
		AtomicBoolean injected = new AtomicBoolean(false);
		JdbcTemplate racingJdbcTemplate = new JdbcTemplate(dataSource) {
			@Override
			public int update(String sql, Object... args) {
				if (sql.trim().startsWith("INSERT INTO mobility_profiles") && injected.compareAndSet(false, true)) {
					super.update(
						"""
							INSERT INTO mobility_profiles (
								user_id, mobility_type, avoid_stairs, require_elevator, allow_escalator,
								minimize_transfers, avoid_long_walks, large_text, high_contrast, simple_view, updated_at
							) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
							""",
						"race-user", "SENIOR", false, false, true, false, false, false, false, false,
						LocalDateTime.of(2026, 6, 17, 9, 0)
					);
				}
				return super.update(sql, args);
			}
		};
		var racingRepository = new JdbcMobilityProfileRepository(racingJdbcTemplate);
		var latest = profile("race-user", MobilityType.WHEELCHAIR, true, true);

		racingRepository.saveProfile(latest);

		assertThat(racingRepository.loadProfile("race-user")).contains(latest);
	}

	private MobilityProfile profile(
		String userId,
		MobilityType mobilityType,
		boolean avoidStairs,
		boolean requireElevator
	) {
		return new MobilityProfile(
			userId,
			mobilityType,
			avoidStairs,
			requireElevator,
			true,
			true,
			true,
			false,
			true,
			false,
			LocalDateTime.of(2026, 6, 17, 9, 30)
		);
	}
}

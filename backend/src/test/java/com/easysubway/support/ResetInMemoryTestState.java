package com.easysubway.support;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import org.junit.jupiter.api.extension.ExtendWith;

/**
 * Spring TestContext를 재부팅({@code @DirtiesContext})하는 대신 테스트 메서드 전후로
 * 컨텍스트 내 {@code InMemory*} 저장소 상태를 초기 스냅샷으로 복원한다.
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Documented
@ExtendWith(InMemoryTestStateResetExtension.class)
public @interface ResetInMemoryTestState {
}

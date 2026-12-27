package com.easysubway.journey.bundle;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("RouteBundleSqliteSchemaReader 압축 해제 경계 검증")
class RouteBundleSqliteSchemaReaderTest {

	@Test
	@DisplayName("빈 압축 페이로드와 0 이하 남은 바이트 한도를 거부한다")
	void rejectsEmptyPayloadAndNonPositiveLimit() {
		var out = new ByteArrayOutputStream();
		assertThatThrownBy(() -> RouteBundleSqliteSchemaReader.copyBounded(new byte[0], out, 1024))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("route-bundle zstd payload is empty");
		assertThatThrownBy(() -> RouteBundleSqliteSchemaReader.copyBounded(new byte[] {1}, out, 0))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("route-bundle total decompression limit exceeded");
	}
}

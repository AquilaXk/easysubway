package com.easysubway.report.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("관리자 시설 신고 화면 링크")
class FacilityReportAdminPageLinksTest {

	@Test
	@DisplayName("저장된 좌표는 위경도 라벨로 표시하고 좌표가 없으면 위치 없음으로 표시한다")
	void coordinateLabelFormatsStoredCoordinatesAndMissingLocation() {
		assertThat(FacilityReportAdminPageLinks.coordinateLabel(
			new BigDecimal("37.302421"),
			new BigDecimal("126.866221")
		)).isEqualTo("37.302421, 126.866221");
		assertThat(FacilityReportAdminPageLinks.coordinateLabel(null, new BigDecimal("126.866221")))
			.isEqualTo("위치 없음");
		assertThat(FacilityReportAdminPageLinks.coordinateLabel(new BigDecimal("37.302421"), null))
			.isEqualTo("위치 없음");
	}
}

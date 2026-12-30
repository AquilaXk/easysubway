package com.easysubway.transit.adapter.in.web;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
	"easysubway.admin.username=admin-user",
	"easysubway.admin.password=admin-test-password"
})
@AutoConfigureMockMvc
@DisplayName("역 시설 상태 공개 API")
class StationFacilityStatusControllerTest {

	@Autowired
	private MockMvc mockMvc;

	@Test
	@DisplayName("익명 요청에 역 시설별 상태와 상태 출처를 no-store로 반환한다")
	void returnsFacilityStatusesWithoutAuthentication() throws Exception {
		mockMvc.perform(get("/api/v1/stations/station-sangnoksu/facility-statuses"))
			.andExpect(status().isOk())
			.andExpect(header().string("Cache-Control", containsString("no-store")))
			.andExpect(jsonPath("$.success").value(true))
			.andExpect(jsonPath("$.data.stationId").value("station-sangnoksu"))
			.andExpect(jsonPath("$.data.facilities[*].facilityId")
				.value(hasItem("facility-sangnoksu-elevator-1")))
			.andExpect(jsonPath("$.data.facilities[*].status").isNotEmpty())
			.andExpect(jsonPath("$.data.facilities[*].statusOrigin")
				.value(hasItem("STATIC")));
	}

	@Test
	@DisplayName("없는 역은 404와 공통 오류 응답으로 닫는다")
	void returnsNotFoundForUnknownStation() throws Exception {
		mockMvc.perform(get("/api/v1/stations/station-does-not-exist/facility-statuses"))
			.andExpect(status().isNotFound())
			.andExpect(jsonPath("$.success").value(false))
			.andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
			.andExpect(jsonPath("$.message").value("역 정보를 찾을 수 없습니다."));
	}
}

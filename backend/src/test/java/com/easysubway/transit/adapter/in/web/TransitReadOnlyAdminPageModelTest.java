package com.easysubway.transit.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.easysubway.admin.web.AdminMasterLabelResolver;
import com.easysubway.common.web.WebMessageResolver;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase;
import com.easysubway.field.application.port.in.FieldVerificationUseCase;
import com.easysubway.report.application.port.in.FacilityReportUseCase;
import com.easysubway.transit.adapter.out.persistence.UnavailableTransitMasterRepository;
import com.easysubway.transit.application.service.TransitMasterService;
import com.easysubway.transit.application.service.TransitMasterTestFactory;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.AccessibilityFacilityType;
import com.easysubway.transit.domain.DataConfidenceLevel;
import com.easysubway.transit.domain.DataSourceType;
import com.easysubway.transit.domain.SimplifiedStationLayoutStatus;
import com.easysubway.transit.domain.StationLayoutSourceType;
import java.security.Principal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.ui.ExtendedModelMap;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.mvc.support.RedirectAttributesModelMap;

@DisplayName("읽기 전용 마스터 데이터 관리자 화면 모델")
class TransitReadOnlyAdminPageModelTest {

	private static final Principal ADMIN = () -> "admin-user";

	private final UnavailableTransitMasterRepository repository = new UnavailableTransitMasterRepository();
	private final TransitMasterService transitMasterService = TransitMasterTestFactory.create(
		repository,
		repository,
		Clock.fixed(Instant.parse("2026-06-12T00:00:00Z"), ZoneId.of("Asia/Seoul"))
	);

	@Test
	@DisplayName("시설 상태 화면은 저장 버튼 비활성화 기준을 전달한다")
	void facilityStatusPageExposesReadOnlyMasterDataFlag() {
		var controller = new TransitFacilityAdminPageController(
			new TransitFacilityStatusAssembler(transitMasterService),
			transitMasterService
		);
		var model = new ExtendedModelMap();

		String viewName = controller.facilitiesPage(null, null, null, null, null, null, null, model);

		assertThat(viewName).isEqualTo("admin/facilities/list");
		assertThat(model.get("masterDataWritable")).isEqualTo(false);
	}

	@Test
	@DisplayName("시설 상태 직접 저장 요청은 읽기 전용 오류를 flash로 돌려보낸다")
	void facilityStatusPostRedirectsWithReadOnlyFlash() {
		var controller = new TransitFacilityAdminPageController(
			new TransitFacilityStatusAssembler(transitMasterService),
			transitMasterService
		);
		var redirectAttributes = new RedirectAttributesModelMap();

		String viewName = controller.updateFacilityStatusFromPage(
			"facility-sangnoksu-elevator-1",
			new TransitFacilityAdminPageController.FacilityStatusForm(AccessibilityFacilityStatus.BROKEN),
			new BeanPropertyBindingResult(new TransitFacilityAdminPageController.FacilityStatusForm(AccessibilityFacilityStatus.BROKEN), "facilityStatusForm"),
			ADMIN,
			redirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		);

		assertThat(viewName).isEqualTo("redirect:/admin/facilities/page");
		assertReadOnlyFlash(redirectAttributes);
	}

	@Test
	@DisplayName("시설 등록·수정 화면은 저장 버튼 비활성화 기준을 전달한다")
	void facilityEditorPageExposesReadOnlyMasterDataFlag() {
		var controller = new TransitStationAdminPageController(
			transitMasterService,
			transitMasterService,
			mock(DatapackReleaseBlockerSummaryUseCase.class),
			mock(FacilityReportUseCase.class),
			mock(FieldVerificationUseCase.class),
			AdminMasterLabelResolver.empty(),
			WebMessageResolver.defaultMessages()
		);
		var model = new ExtendedModelMap();

		String viewName = controller.facilityEditorPage("station-sangnoksu", "facility-sangnoksu-elevator-1", model);

		assertThat(viewName).isEqualTo("admin/facilities/editor");
		assertThat(model.get("masterDataWritable")).isEqualTo(false);
	}

	@Test
	@DisplayName("시설 등록·수정 직접 저장 요청은 읽기 전용 오류를 flash로 돌려보낸다")
	void facilityEditorPostRedirectsWithReadOnlyFlash() {
		var controller = new TransitStationAdminPageController(
			transitMasterService,
			transitMasterService,
			mock(DatapackReleaseBlockerSummaryUseCase.class),
			mock(FacilityReportUseCase.class),
			mock(FieldVerificationUseCase.class),
			AdminMasterLabelResolver.empty(),
			WebMessageResolver.defaultMessages()
		);
		var redirectAttributes = new RedirectAttributesModelMap();

		String viewName = controller.saveFacilityFromPage(
			new TransitStationAdminPageController.FacilityEditorForm(
				"facility-sangnoksu-elevator-1",
				"station-sangnoksu",
				null,
				AccessibilityFacilityType.ELEVATOR,
				"1번 출구 엘리베이터",
				"B1",
				"1F",
				null,
				null,
				"휠체어 이동 가능",
				AccessibilityFacilityStatus.BROKEN,
				DataConfidenceLevel.HIGH,
				DataSourceType.OFFICIAL_API
			),
			new BeanPropertyBindingResult(new TransitStationAdminPageController.FacilityEditorForm(
				"facility-sangnoksu-elevator-1",
				"station-sangnoksu",
				null,
				AccessibilityFacilityType.ELEVATOR,
				"1번 출구 엘리베이터",
				"B1",
				"1F",
				null,
				null,
				"휠체어 이동 가능",
				AccessibilityFacilityStatus.BROKEN,
				DataConfidenceLevel.HIGH,
				DataSourceType.OFFICIAL_API
			), "facilityForm"),
			ADMIN,
			redirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		);

		assertThat(viewName)
			.isEqualTo("redirect:/admin/facilities/editor/page?stationId=station-sangnoksu&facilityId=facility-sangnoksu-elevator-1");
		assertReadOnlyFlash(redirectAttributes);
	}

	@Test
	@DisplayName("읽기 전용 모드에서 신규 시설 생성 실패 시 facilityId=null 대신 stationId만 인코딩해 리다이렉트한다")
	void facilityEditorCreateReadOnlyOmitsNullFacilityIdAndEncodesQueryParam() {
		var controller = new TransitStationAdminPageController(
			transitMasterService,
			transitMasterService,
			mock(DatapackReleaseBlockerSummaryUseCase.class),
			mock(FacilityReportUseCase.class),
			mock(FieldVerificationUseCase.class),
			AdminMasterLabelResolver.empty(),
			WebMessageResolver.defaultMessages()
		);
		var redirectAttributes = readOnlyFlash();
		var form = new TransitStationAdminPageController.FacilityEditorForm(
			null,
			"station-sangnoksu",
			null,
			AccessibilityFacilityType.ELEVATOR,
			"신규 엘리베이터",
			"B1",
			"1F",
			null,
			null,
			"테스트",
			AccessibilityFacilityStatus.BROKEN,
			DataConfidenceLevel.HIGH,
			DataSourceType.OFFICIAL_API
		);

		String viewName = controller.saveFacilityFromPage(
			form,
			new BeanPropertyBindingResult(form, "facilityForm"),
			ADMIN,
			redirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		);

		assertThat(viewName)
			.isEqualTo("redirect:/admin/facilities/editor/page?stationId=station-sangnoksu");
		assertReadOnlyFlash(redirectAttributes);

		var readOnlyAdminUseCase = mock(com.easysubway.transit.application.port.in.TransitMasterAdminUseCase.class);
		org.mockito.Mockito.doThrow(new com.easysubway.transit.domain.MasterDataWriteNotAllowedException())
			.when(readOnlyAdminUseCase)
			.createAccessibilityFacility(org.mockito.ArgumentMatchers.any());
		var encodingController = new TransitStationAdminPageController(
			transitMasterService,
			readOnlyAdminUseCase,
			mock(DatapackReleaseBlockerSummaryUseCase.class),
			mock(FacilityReportUseCase.class),
			mock(FieldVerificationUseCase.class),
			AdminMasterLabelResolver.empty(),
			WebMessageResolver.defaultMessages()
		);
		var encodedForm = new TransitStationAdminPageController.FacilityEditorForm(
			null,
			"station+1&injected=1%20{x} 서울",
			null,
			AccessibilityFacilityType.ELEVATOR,
			"신규 엘리베이터",
			"B1",
			"1F",
			null,
			null,
			"테스트",
			AccessibilityFacilityStatus.BROKEN,
			DataConfidenceLevel.HIGH,
			DataSourceType.OFFICIAL_API
		);
		String encodedView = encodingController.saveFacilityFromPage(
			encodedForm,
			new BeanPropertyBindingResult(encodedForm, "facilityForm"),
			ADMIN,
			readOnlyFlash(),
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		);
		assertThat(encodedView)
			.isEqualTo("redirect:/admin/facilities/editor/page?stationId=station%2B1%26injected%3D1%2520%7Bx%7D%20%EC%84%9C%EC%9A%B8");

		var blankStationForm = new TransitStationAdminPageController.FacilityEditorForm(
			null,
			"   ",
			null,
			AccessibilityFacilityType.ELEVATOR,
			"신규 엘리베이터",
			"B1",
			"1F",
			null,
			null,
			"테스트",
			AccessibilityFacilityStatus.BROKEN,
			DataConfidenceLevel.HIGH,
			DataSourceType.OFFICIAL_API
		);
		String blankStationView = encodingController.saveFacilityFromPage(
			blankStationForm,
			new BeanPropertyBindingResult(blankStationForm, "facilityForm"),
			ADMIN,
			readOnlyFlash(),
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		);
		assertThat(blankStationView).isEqualTo("redirect:/admin/facilities/editor/page");

		var readOnlyLayoutAdmin = mock(com.easysubway.transit.application.port.in.TransitMasterAdminUseCase.class);
		var layoutQuery = mock(com.easysubway.transit.application.port.in.TransitMasterQueryUseCase.class);
		var mockedLayout = mock(com.easysubway.transit.domain.SimplifiedStationLayout.class);
		org.mockito.Mockito.when(mockedLayout.id()).thenReturn("layout-1");
		org.mockito.Mockito.when(layoutQuery.listSimplifiedStationLayouts("../evil?x=1#frag"))
			.thenReturn(java.util.List.of(mockedLayout));
		org.mockito.Mockito.doThrow(new com.easysubway.transit.domain.MasterDataWriteNotAllowedException())
			.when(readOnlyLayoutAdmin)
			.updateSimplifiedStationLayoutStatus(org.mockito.ArgumentMatchers.any());
		var layoutController = new TransitStationLayoutAdminPageController(readOnlyLayoutAdmin, layoutQuery);
		var statusForm = new TransitStationLayoutAdminPageController.LayoutStatusForm(SimplifiedStationLayoutStatus.READY_FOR_REVIEW);
		String layoutRedirect = layoutController.updateLayoutStatusFromPage(
			"../evil?x=1#frag",
			"layout-1",
			statusForm,
			new BeanPropertyBindingResult(statusForm, "layoutStatusForm"),
			ADMIN,
			readOnlyFlash(),
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		);
		assertThat(layoutRedirect)
			.isEqualTo("redirect:/admin/stations/..%2Fevil%3Fx%3D1%23frag/layouts/page");
	}

	@Test
	@DisplayName("역 구조도 화면은 저장 버튼 비활성화 기준을 전달한다")
	void stationLayoutPageExposesReadOnlyMasterDataFlag() {
		var controller = new TransitStationLayoutAdminPageController(transitMasterService, transitMasterService);
		var model = new ExtendedModelMap();

		String viewName = controller.stationLayoutsPage("station-sangnoksu", model);

		assertThat(viewName).isEqualTo("admin/stations/layouts");
		assertThat(model.get("masterDataWritable")).isEqualTo(false);
	}

	@Test
	@DisplayName("역 구조도 직접 저장 요청은 읽기 전용 오류를 flash로 돌려보낸다")
	void stationLayoutPostsRedirectWithReadOnlyFlash() {
		var controller = new TransitStationLayoutAdminPageController(transitMasterService, transitMasterService);
		var layoutStatusRedirectAttributes = readOnlyFlash();
		var sourceRedirectAttributes = readOnlyFlash();
		var nodeRedirectAttributes = readOnlyFlash();
		var edgeRedirectAttributes = readOnlyFlash();

		assertStationLayoutReadOnlyRedirect(controller.updateLayoutStatusFromPage(
			"station-sangnoksu",
			"layout-sangnoksu-draft",
			new TransitStationLayoutAdminPageController.LayoutStatusForm(SimplifiedStationLayoutStatus.READY_FOR_REVIEW),
			new BeanPropertyBindingResult(new TransitStationLayoutAdminPageController.LayoutStatusForm(SimplifiedStationLayoutStatus.READY_FOR_REVIEW), "layoutStatusForm"),
			ADMIN,
			layoutStatusRedirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		), layoutStatusRedirectAttributes);
		assertStationLayoutReadOnlyRedirect(controller.updateStationLayoutSourceFromPage(
			"station-sangnoksu",
			"layout-source-sangnoksu-station-map",
			new TransitStationLayoutAdminPageController.LayoutSourceForm(
				StationLayoutSourceType.OPERATOR_PAGE,
				"상록수역 운영기관 안내 페이지",
				"https://www.seoulmetro.co.kr/station/sangnoksu",
				"운영기관 페이지 확인용",
				true,
				false,
				LocalDate.of(2026, 6, 13),
				LocalDate.of(2026, 6, 14)
			),
			new BeanPropertyBindingResult(new TransitStationLayoutAdminPageController.LayoutSourceForm(
				StationLayoutSourceType.OPERATOR_PAGE,
				"상록수역 운영기관 안내 페이지",
				"https://www.seoulmetro.co.kr/station/sangnoksu",
				"운영기관 페이지 확인용",
				true,
				false,
				LocalDate.of(2026, 6, 13),
				LocalDate.of(2026, 6, 14)
			), "layoutSourceForm"),
			ADMIN,
			sourceRedirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		), sourceRedirectAttributes);
		assertStationLayoutReadOnlyRedirect(controller.updateRouteNodeDisplayFromPage(
			"station-sangnoksu",
			"node-sangnoksu-elevator-1",
			new TransitStationLayoutAdminPageController.RouteNodeForm(
				132,
				256,
				"1번 출구 승강기",
				"휠체어와 유모차 이동 가능"
			),
			new BeanPropertyBindingResult(new TransitStationLayoutAdminPageController.RouteNodeForm(
				132,
				256,
				"1번 출구 승강기",
				"휠체어와 유모차 이동 가능"
			), "routeNodeForm"),
			ADMIN,
			nodeRedirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		), nodeRedirectAttributes);
		assertStationLayoutReadOnlyRedirect(controller.updateRouteEdgeFromPage(
			"station-sangnoksu",
			"edge-sangnoksu-elevator-to-faregate",
			new TransitStationLayoutAdminPageController.RouteEdgeForm(
				34,
				90,
				false,
				true,
				false,
				1,
				5,
				88,
				true
			),
			new BeanPropertyBindingResult(new TransitStationLayoutAdminPageController.RouteEdgeForm(
				34,
				90,
				false,
				true,
				false,
				1,
				5,
				88,
				true
			), "routeEdgeForm"),
			ADMIN,
			edgeRedirectAttributes,
			new ExtendedModelMap(),
			new MockHttpServletResponse()
		), edgeRedirectAttributes);
	}

	private static RedirectAttributesModelMap readOnlyFlash() {
		return new RedirectAttributesModelMap();
	}

	private static void assertStationLayoutReadOnlyRedirect(
		String viewName,
		RedirectAttributesModelMap redirectAttributes
	) {
		assertThat(viewName).isEqualTo("redirect:/admin/stations/station-sangnoksu/layouts/page");
		assertReadOnlyFlash(redirectAttributes);
	}

	private static void assertReadOnlyFlash(RedirectAttributesModelMap redirectAttributes) {
		assertThat(redirectAttributes.getFlashAttributes().get("masterDataError"))
			.isEqualTo("운영 마스터 데이터가 읽기 전용입니다.");
	}

	@Test
	@DisplayName("좌표가 null인 역의 상세 모델은 'null' 문자열 대신 빈 문자열을 노출한다")
	void stationDetailFormatsMissingCoordinatesAsBlank() {
		var yongsanDetail = TransitStationAdminPageController.StationDetail.from(
			transitMasterService.getStation("station-8aa315864466")
		);
		var oksuDetail = TransitStationAdminPageController.StationDetail.from(
			transitMasterService.getStation("station-c0679b9a6cf8")
		);

		assertThat(yongsanDetail.latitude()).isEmpty();
		assertThat(yongsanDetail.longitude()).isEmpty();
		assertThat(oksuDetail.latitude()).isEqualTo("37.541653");
		assertThat(oksuDetail.longitude()).isEqualTo("127.017303");
	}
}

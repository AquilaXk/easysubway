package com.easysubway.architecture;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.tngtech.archunit.core.domain.Dependency;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;

@AnalyzeClasses(packages = "com.easysubway", importOptions = ImportOption.DoNotIncludeTests.class)
class PackageDependencyRulesTest {

	@ArchTest
	static final ArchRule realtime은_admin을_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.realtime..")
		.should().dependOnClassesThat().resideInAnyPackage("com.easysubway.admin..");

	@ArchTest
	static final ArchRule report는_route를_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.report..")
		.should().dependOnClassesThat().resideInAnyPackage("com.easysubway.route..");

	@ArchTest
	static final ArchRule datapack은_runtime_feature를_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.datapack..")
		.should().dependOnClassesThat().resideInAnyPackage(
			"com.easysubway.report..",
			"com.easysubway.realtime..",
			"com.easysubway.route.."
		);

	@ArchTest
	static final ArchRule route_application은_adapter를_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.route.application..")
		.should().dependOnClassesThat().resideInAnyPackage("com.easysubway.route.adapter..");

	@ArchTest
	static final ArchRule route_application_port_in은_port_out을_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.route.application.port.in..")
		.should().dependOnClassesThat().resideInAnyPackage("com.easysubway.route.application.port.out..");

	@ArchTest
	static final ArchRule journey_raptor_adapters는_legacy_mobility를_모른다 = noClasses()
		.that().haveFullyQualifiedName("com.easysubway.route.application.service.JourneyRaptorAdapter")
		.or().haveFullyQualifiedName("com.easysubway.route.application.service.JourneyRealtimeAdapter")
		.should().dependOnClassesThat().haveFullyQualifiedName("com.easysubway.profile.domain.MobilityType");

	@ArchTest
	static final ArchRule route_domain은_framework을_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.route.domain..")
		.should().dependOnClassesThat().resideInAnyPackage(
			"org.springframework..", "jakarta.servlet..", "javax.servlet..",
			"java.sql..", "javax.sql..", "io.micrometer.."
		);

	@ArchTest
	static final ArchRule route_domain은_jackson을_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.route.domain..")
		.should().dependOnClassesThat().resideInAnyPackage("com.fasterxml.jackson..")
		.because("route 도메인은 직렬화 라이브러리에 의존하지 않는다");

	@ArchTest
	static final ArchRule common은_도메인_패키지를_모른다 = noClasses()
		.that().resideInAPackage("com.easysubway.common..")
		.should().dependOnClassesThat().resideInAnyPackage(
			"com.easysubway.admin..",
			"com.easysubway.ads..",
			"com.easysubway.collection..",
			"com.easysubway.config..",
			"com.easysubway.datapack..",
			"com.easysubway.favorite..",
			"com.easysubway.field..",
			"com.easysubway.health..",
			"com.easysubway.journey..",
			"com.easysubway.notice..",
			"com.easysubway.notification..",
			"com.easysubway.operator..",
			"com.easysubway.profile..",
			"com.easysubway.quality..",
			"com.easysubway.realtime..",
			"com.easysubway.report..",
			"com.easysubway.route..",
			"com.easysubway.train..",
			"com.easysubway.transit..",
			"com.easysubway.usage..",
			"com.easysubway.user.."
		)
		.because("common은 공유 기반 계층이므로 도메인·조립 패키지에 역의존할 수 없다");

	/**
	 * 최상위 도메인 패키지 간 양방향 순환 의존성 래칫.
	 * 새 순환이 생기면 즉시 실패하고, 기존 순환이 해소되면 이 목록에서 제거해 다시 늘어나지 않게 고정한다.
	 */
	private static final Set<String> ALLOWED_LEGACY_BIDIRECTIONAL_PACKAGE_CYCLES = Set.of(
		"admin <-> datapack",
		"admin <-> notification",
		"admin <-> quality",
		"admin <-> report",
		"admin <-> route",
		"admin <-> transit",
		"admin <-> usage",
		"journey <-> route",
		"journey <-> transit",
		"notification <-> report",
		"notification <-> transit",
		"report <-> transit"
	);

	@ArchTest
	static void 최상위_패키지_양방향_순환은_허용목록을_초과하지_않는다(JavaClasses classes) {
		Map<String, Set<String>> edges = new HashMap<>();
		for (JavaClass origin : classes) {
			String fromSlice = topLevelSlice(origin.getPackageName());
			if (fromSlice == null) {
				continue;
			}
			for (Dependency dependency : origin.getDirectDependenciesFromSelf()) {
				String toSlice = topLevelSlice(dependency.getTargetClass().getPackageName());
				if (toSlice != null && !toSlice.equals(fromSlice)) {
					edges.computeIfAbsent(fromSlice, ignored -> new HashSet<>()).add(toSlice);
				}
			}
		}
		Set<String> bidirectionalPairs = new TreeSet<>();
		for (var entry : edges.entrySet()) {
			String left = entry.getKey();
			for (String right : entry.getValue()) {
				if (left.compareTo(right) < 0 && edges.getOrDefault(right, Set.of()).contains(left)) {
					bidirectionalPairs.add(left + " <-> " + right);
				}
			}
		}
		assertThat(bidirectionalPairs)
			.as("최상위 패키지 양방향 순환은 기존 허용 목록에서 증가할 수 없으며, 해소 시 목록을 축소해야 한다")
			.containsExactlyInAnyOrderElementsOf(ALLOWED_LEGACY_BIDIRECTIONAL_PACKAGE_CYCLES);
	}

	private static String topLevelSlice(String packageName) {
		String prefix = "com.easysubway.";
		if (!packageName.startsWith(prefix)) {
			return null;
		}
		String remainder = packageName.substring(prefix.length());
		int dot = remainder.indexOf('.');
		return dot < 0 ? remainder : remainder.substring(0, dot);
	}

	@ArchTest
	static final ArchRule 웹_진입점은_레거시_경로검색을_모른다 = noClasses()
		.that().resideInAPackage("..adapter.in.web..")
		.should().dependOnClassesThat()
		.haveFullyQualifiedName("com.easysubway.route.application.port.in.RouteSearchUseCase")
		.because("공개 경로 탐색은 Journey V3 서버 공인 라우팅만 쓴다");

	@Test
	void application_to_adapter_위반을_포착한다() {
		assertThrows(AssertionError.class, () -> route_application은_adapter를_모른다.check(
			new ClassFileImporter().importPackages("com.easysubway.route.application.fixture.adapter")
		));
	}

	@Test
	void port_in_to_port_out_위반을_포착한다() {
		assertThrows(AssertionError.class, () -> route_application_port_in은_port_out을_모른다.check(
			new ClassFileImporter().importPackages("com.easysubway.route.application.port.in.fixture")
		));
	}

	@Test
	void domain_to_framework_위반을_포착한다() {
		assertThrows(AssertionError.class, () -> route_domain은_framework을_모른다.check(
			new ClassFileImporter().importPackages("com.easysubway.route.domain.fixture")
		));
		assertThrows(AssertionError.class, () -> route_domain은_jackson을_모른다.check(
			new ClassFileImporter().importPackages("com.easysubway.route.domain.fixture")
		));
		assertThrows(AssertionError.class, () -> route_domain은_framework을_모른다.check(
			new ClassFileImporter().importPackages("com.easysubway.route.domain.fixture.jdbc")
		));
	}
}

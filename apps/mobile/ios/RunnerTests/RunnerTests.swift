import Flutter
import UIKit
import XCTest
@testable import Runner

final class RunnerTests: XCTestCase {
  func testJourneyDeepLinkSanitizerAcceptsValidOriginAndDestination() {
    let url = URL(string: "easysubway://journey?origin=station-sadang&dest=station-gangnam")
    XCTAssertTrue(EasySubwayDeepLinkSanitizer.isValidJourneyDeepLink(url))
    XCTAssertTrue(EasySubwayDeepLinkSanitizer.isAllowedDeepLink(url))
  }

  func testJourneyDeepLinkSanitizerRejectsInvalidParametersAndSameStation() {
    let invalidUrls = [
      "easysubway://journey?origin=station-sadang&dest=station-sadang",
      "easysubway://journey?origin=station-sadang&dest=station-gangnam&extra=1",
      "easysubway://journey/extra?origin=station-sadang&dest=station-gangnam",
      "easysubway://journey?origin=station-sadang&dest=station-gangnam#frag",
      "https://journey?origin=station-sadang&dest=station-gangnam",
      "easysubway://user@journey?origin=a&dest=b",
      "easysubway://journey:8080?origin=a&dest=b",
      "easysubway://journey?origin=\(String(repeating: "a", count: 65))&dest=b",
    ]
    for raw in invalidUrls {
      XCTAssertFalse(
        EasySubwayDeepLinkSanitizer.isValidJourneyDeepLink(URL(string: raw)),
        "Expected invalid journey URL to be rejected: \(raw)"
      )
    }
  }

  func testStationDetailDeepLinkSanitizerValidatesAllowlist() {
    let validWithLine = URL(string: "easysubway://station/detail?stationId=station-sadang&lineId=seoul-2")
    let validWithoutLine = URL(string: "easysubway://station/detail?stationId=station-sadang")
    XCTAssertTrue(EasySubwayDeepLinkSanitizer.isValidStationDetailDeepLink(validWithLine))
    XCTAssertTrue(EasySubwayDeepLinkSanitizer.isValidStationDetailDeepLink(validWithoutLine))

    let invalidUrls = [
      "easysubway://station/other?stationId=station-sadang",
      "easysubway://station/detail?lineId=seoul-2",
      "easysubway://station/detail?stationId=station-sadang&unknown=1",
      "easysubway://station/detail?stationId=../etc/passwd",
    ]
    for raw in invalidUrls {
      XCTAssertFalse(
        EasySubwayDeepLinkSanitizer.isValidStationDetailDeepLink(URL(string: raw)),
        "Expected invalid station detail URL to be rejected: \(raw)"
      )
    }
  }

  func testLocationRequestTimeoutControllerFiresOnTimeout() {
    let expectation = expectation(description: "location timeout fires")
    let controller = LocationRequestTimeoutController(timeoutSeconds: 0.05)

    controller.schedule {
      expectation.fulfill()
    }
    XCTAssertTrue(controller.isScheduled)

    wait(for: [expectation], timeout: 1.0)
    XCTAssertFalse(controller.isScheduled)
  }

  func testLocationRequestTimeoutControllerCancelPreventsFiring() {
    let invertedExpectation = expectation(description: "cancelled timeout must not fire")
    invertedExpectation.isInverted = true
    let controller = LocationRequestTimeoutController(timeoutSeconds: 0.05)

    controller.schedule {
      invertedExpectation.fulfill()
    }
    XCTAssertTrue(controller.isScheduled)
    controller.cancel()
    XCTAssertFalse(controller.isScheduled)

    wait(for: [invertedExpectation], timeout: 0.15)
  }
}

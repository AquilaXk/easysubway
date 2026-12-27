import CoreLocation
import Flutter
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate, CLLocationManagerDelegate {
  private let locationChannelName = "com.easysubway.easysubway_mobile/location"
  private let notificationChannelName = "com.easysubway.easysubway_mobile/notifications"
  private let locationManager = CLLocationManager()
  private let locationTimeoutController = LocationRequestTimeoutController(
    timeoutSeconds: LocationRequestTimeoutController.defaultTimeoutSeconds
  )
  private var pendingLocationResult: FlutterResult?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    locationManager.delegate = self
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  deinit {
    locationTimeoutController.cancel()
    locationManager.delegate = nil
    finishLocationRequest(errorCode: "locationUnavailable")
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    // Flutter 화면은 공통 로직을 유지하고, iOS 권한과 센서 접근만 네이티브에서 처리한다.
    let channel = FlutterMethodChannel(
      name: locationChannelName,
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    channel.setMethodCallHandler { [weak self] call, result in
      if call.method == "needsLocationPermissionRequest" {
        result(self?.needsLocationPermissionRequest() ?? true)
        return
      }
      if call.method == "openLocationSettings" {
        self?.openLocationSettings(result)
        return
      }
      guard call.method == "currentLocation" else {
        result(FlutterMethodNotImplemented)
        return
      }
      self?.handleCurrentLocation(result)
    }

    let notificationChannel = FlutterMethodChannel(
      name: notificationChannelName,
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    notificationChannel.setMethodCallHandler { [weak self] call, result in
      if call.method == "notificationPermissionStatus" {
        self?.notificationPermissionStatus(result)
        return
      }
      guard call.method == "requestNotificationPermission" else {
        result(FlutterMethodNotImplemented)
        return
      }
      self?.requestNotificationPermission(result)
    }
  }

  private func handleCurrentLocation(_ result: @escaping FlutterResult) {
    if pendingLocationResult != nil {
      result(FlutterError(code: "locationUnavailable", message: nil, details: nil))
      return
    }

    pendingLocationResult = result

    switch currentAuthorizationStatus(for: locationManager) {
    case .notDetermined:
      locationManager.requestWhenInUseAuthorization()
    case .restricted, .denied:
      finishLocationRequest(errorCode: "permissionDenied")
    case .authorizedAlways, .authorizedWhenInUse:
      requestLocation()
    @unknown default:
      finishLocationRequest(errorCode: "locationUnavailable")
    }
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    guard pendingLocationResult != nil else {
      return
    }

    switch currentAuthorizationStatus(for: manager) {
    case .authorizedAlways, .authorizedWhenInUse:
      requestLocation()
    case .restricted, .denied:
      finishLocationRequest(errorCode: "permissionDenied")
    case .notDetermined:
      break
    @unknown default:
      finishLocationRequest(errorCode: "locationUnavailable")
    }
  }

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    guard let location = locations.last else {
      finishLocationRequest(errorCode: "locationUnavailable")
      return
    }

    finishLocationRequest(value: [
      "latitude": location.coordinate.latitude,
      "longitude": location.coordinate.longitude,
      "accuracyMeters": location.horizontalAccuracy >= 0 ? location.horizontalAccuracy : nil,
      "measuredAtMillis": Int(location.timestamp.timeIntervalSince1970 * 1000),
      "provider": "core-location",
      "isMocked": isMockedLocation(location),
      "permissionPrecision": permissionPrecision(),
    ])
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    let nsError = error as NSError
    if nsError.domain == kCLErrorDomain && nsError.code == CLError.denied.rawValue {
      finishLocationRequest(errorCode: "permissionDenied")
    } else {
      finishLocationRequest(errorCode: "locationUnavailable")
    }
  }

  private func requestLocation() {
    guard CLLocationManager.locationServicesEnabled() else {
      finishLocationRequest(errorCode: "locationDisabled")
      return
    }
    locationTimeoutController.schedule { [weak self] in
      self?.handleLocationTimeout()
    }
    locationManager.requestLocation()
  }

  private func handleLocationTimeout() {
    locationManager.stopUpdatingLocation()
    finishLocationRequest(errorCode: "locationUnavailable")
  }

  private func currentAuthorizationStatus(for manager: CLLocationManager) -> CLAuthorizationStatus {
    if #available(iOS 14.0, *) {
      return manager.authorizationStatus
    }
    return CLLocationManager.authorizationStatus()
  }

  private func needsLocationPermissionRequest() -> Bool {
    switch currentAuthorizationStatus(for: locationManager) {
    case .authorizedAlways, .authorizedWhenInUse:
      return false
    case .notDetermined, .restricted, .denied:
      return true
    @unknown default:
      return true
    }
  }

  private func permissionPrecision() -> String {
    if #available(iOS 14.0, *) {
      return locationManager.accuracyAuthorization == .fullAccuracy ? "precise" : "approximate"
    }
    return "precise"
  }

  private func isMockedLocation(_ location: CLLocation) -> Bool {
    if #available(iOS 15.0, *) {
      return location.sourceInformation?.isSimulatedBySoftware ?? false
    }
    return false
  }

  private func openLocationSettings(_ result: @escaping FlutterResult) {
    guard let url = URL(string: UIApplication.openSettingsURLString) else {
      result(false)
      return
    }
    UIApplication.shared.open(url, options: [:]) { success in
      result(success)
    }
  }

  private func notificationPermissionStatus(_ result: @escaping FlutterResult) {
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      DispatchQueue.main.async {
        var granted =
          settings.authorizationStatus == .authorized ||
          settings.authorizationStatus == .provisional
        if #available(iOS 14.0, *), settings.authorizationStatus == .ephemeral {
          granted = true
        }
        result(granted)
      }
    }
  }

  private func requestNotificationPermission(_ result: @escaping FlutterResult) {
    // iOS 권한 팝업은 사용자가 알림 켜기를 누른 뒤에만 띄운다.
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) {
      granted,
      error in
      DispatchQueue.main.async {
        if error != nil {
          result(FlutterError(code: "notificationUnavailable", message: nil, details: nil))
          return
        }
        result(granted)
      }
    }
  }

  private func finishLocationRequest(value: Any? = nil, errorCode: String? = nil) {
    locationTimeoutController.cancel()
    guard let result = pendingLocationResult else {
      return
    }
    pendingLocationResult = nil

    if let errorCode {
      result(FlutterError(code: errorCode, message: nil, details: nil))
      return
    }
    result(value)
  }
}

/// Deterministic timeout controller for single-shot location requests.
/// Matches Android MainActivity.locationTimeoutMillis (10s) so pending FlutterResult
/// callbacks can never hang permanently when CoreLocation does not respond.
internal final class LocationRequestTimeoutController {
  /// Measured parity constraint: matches Android MainActivity 10-second timeout.
  static let defaultTimeoutSeconds: TimeInterval = 10.0

  private let timeoutSeconds: TimeInterval
  private let queue: DispatchQueue
  private var workItem: DispatchWorkItem?

  init(timeoutSeconds: TimeInterval = defaultTimeoutSeconds, queue: DispatchQueue = .main) {
    self.timeoutSeconds = timeoutSeconds
    self.queue = queue
  }

  deinit {
    cancel()
  }

  var isScheduled: Bool {
    workItem != nil
  }

  func schedule(onTimeout: @escaping () -> Void) {
    cancel()
    var item: DispatchWorkItem?
    item = DispatchWorkItem { [weak self] in
      guard let self, let current = item, !current.isCancelled else {
        return
      }
      self.workItem = nil
      onTimeout()
    }
    guard let scheduledItem = item else {
      return
    }
    workItem = scheduledItem
    queue.asyncAfter(deadline: .now() + timeoutSeconds, execute: scheduledItem)
  }

  func cancel() {
    workItem?.cancel()
    workItem = nil
  }
}

/// Allowlist validator for easysubway:// deep links matching Android MainActivity.
internal enum EasySubwayDeepLinkSanitizer {
  static let scheme = "easysubway"
  private static let maxIdentifierLength = 64

  static func isAllowedDeepLink(_ url: URL?) -> Bool {
    isValidJourneyDeepLink(url) || isValidStationDetailDeepLink(url)
  }

  static func isValidJourneyDeepLink(_ url: URL?) -> Bool {
    guard let components = validatedBaseComponents(url, expectedHost: "journey") else {
      return false
    }
    if !components.path.isEmpty && components.path != "/" {
      return false
    }
    guard let queryItems = components.queryItems, !queryItems.isEmpty else {
      return false
    }
    guard queryItems.allSatisfy({ $0.name == "origin" || $0.name == "dest" }) else {
      return false
    }
    let origin = queryItems.first(where: { $0.name == "origin" })?.value?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let dest = queryItems.first(where: { $0.name == "dest" })?.value?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard isValidIdentifier(origin), isValidIdentifier(dest), origin != dest else {
      return false
    }
    return true
  }

  static func isValidStationDetailDeepLink(_ url: URL?) -> Bool {
    guard let components = validatedBaseComponents(url, expectedHost: "station") else {
      return false
    }
    guard components.path == "/detail" else {
      return false
    }
    guard let queryItems = components.queryItems, !queryItems.isEmpty else {
      return false
    }
    guard queryItems.allSatisfy({ $0.name == "stationId" || $0.name == "lineId" }) else {
      return false
    }
    let stationId = queryItems.first(where: { $0.name == "stationId" })?.value?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard isValidIdentifier(stationId) else {
      return false
    }
    if let rawLineId = queryItems.first(where: { $0.name == "lineId" })?.value?
      .trimmingCharacters(in: .whitespacesAndNewlines),
      !rawLineId.isEmpty,
      !isValidIdentifier(rawLineId)
    {
      return false
    }
    return true
  }

  private static func validatedBaseComponents(_ url: URL?, expectedHost: String) -> URLComponents? {
    guard let url,
      let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
      components.scheme?.lowercased() == scheme,
      components.host == expectedHost,
      components.user == nil,
      components.password == nil,
      components.port == nil,
      components.fragment == nil
    else {
      return nil
    }
    return components
  }

  private static func isValidIdentifier(_ value: String) -> Bool {
    guard !value.isEmpty, value.count <= maxIdentifierLength else {
      return false
    }
    return value.unicodeScalars.allSatisfy { scalar in
      let v = scalar.value
      return (v >= 0x30 && v <= 0x39) // 0-9
        || (v >= 0x41 && v <= 0x5A) // A-Z
        || (v >= 0x61 && v <= 0x7A) // a-z
        || v == 0x2E // .
        || v == 0x5F // _
        || v == 0x3A // :
        || v == 0x2D // -
    }
  }
}

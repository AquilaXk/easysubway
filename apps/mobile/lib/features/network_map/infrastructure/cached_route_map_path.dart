import 'dart:collection';
import 'dart:ui';

/// Parsed route-map path와 이미 계산한 source bounds를 함께 보관한다.
class CachedRouteMapPath {
  const CachedRouteMapPath(this.path, this.bounds);

  final Path path;
  final Rect bounds;
}

const int _maxRouteMapPathCacheEntries = 1024;
final LinkedHashMap<(String, double, double), CachedRouteMapPath>
_routeMapPathCache =
    LinkedHashMap<(String, double, double), CachedRouteMapPath>();

CachedRouteMapPath cachedRouteMapPath(String pathData, Offset origin) {
  final key = (pathData, origin.dx, origin.dy);
  final existing = _routeMapPathCache.remove(key);
  if (existing != null) {
    _routeMapPathCache[key] = existing;
    return existing;
  }
  final path = _pathFromSvg(pathData).shift(-origin);
  final created = CachedRouteMapPath(path, path.getBounds());
  if (_routeMapPathCache.length >= _maxRouteMapPathCacheEntries) {
    _routeMapPathCache.remove(_routeMapPathCache.keys.first);
  }
  _routeMapPathCache[key] = created;
  return created;
}

const List<double> _svgPow10 = <double>[
  1e0,
  1e1,
  1e2,
  1e3,
  1e4,
  1e5,
  1e6,
  1e7,
  1e8,
  1e9,
  1e10,
  1e11,
  1e12,
  1e13,
  1e14,
  1e15,
];

/// 단일 패스 ASCII 스캐너로 SVG path 토큰을 무할당 파싱한다(RegExp·토큰 리스트 제거).
class _SvgPathScanner {
  _SvgPathScanner(this.data) : length = data.length;

  final String data;
  final int length;
  int pos = 0;

  static bool _isAsciiLetterCode(int code) {
    final upper = code & 0xDF;
    return upper >= 0x41 && upper <= 0x5A;
  }

  static bool _isDigit(int code) => code >= 0x30 && code <= 0x39;

  bool _isNumberStart(int index) {
    final c = data.codeUnitAt(index);
    return _isDigit(c) ||
        (c == 0x2D &&
            index + 1 < length &&
            _isDigit(data.codeUnitAt(index + 1)));
  }

  bool skipSeparators() {
    while (pos < length) {
      final c = data.codeUnitAt(pos);
      if (_isAsciiLetterCode(c) || _isNumberStart(pos)) {
        return true;
      }
      pos += 1;
    }
    return false;
  }

  bool get isAtCommand =>
      pos < length && _isAsciiLetterCode(data.codeUnitAt(pos));

  int readCommand() => data.codeUnitAt(pos++);

  double readNumber() {
    if (!skipSeparators()) {
      throw const FormatException('Unexpected end of SVG path number');
    }
    if (isAtCommand) {
      throw const FormatException('Expected SVG path number before command');
    }
    final startPos = pos;
    var negative = false;
    if (data.codeUnitAt(pos) == 0x2D) {
      negative = true;
      pos += 1;
    }
    var mantissa = 0;
    var sigDigits = 0;
    var hasDigits = false;
    while (pos < length) {
      final c = data.codeUnitAt(pos);
      if (!_isDigit(c)) break;
      final digit = c - 0x30;
      hasDigits = true;
      if (sigDigits > 0 || digit != 0) {
        if (sigDigits < 15) {
          mantissa = mantissa * 10 + digit;
        }
        sigDigits += 1;
      }
      pos += 1;
    }
    var fracDigits = 0;
    if (pos + 1 < length &&
        data.codeUnitAt(pos) == 0x2E &&
        _isDigit(data.codeUnitAt(pos + 1))) {
      pos += 1;
      while (pos < length) {
        final c = data.codeUnitAt(pos);
        if (!_isDigit(c)) break;
        final digit = c - 0x30;
        hasDigits = true;
        if (sigDigits > 0 || digit != 0) {
          if (sigDigits < 15) {
            mantissa = mantissa * 10 + digit;
          }
          sigDigits += 1;
        }
        fracDigits += 1;
        pos += 1;
      }
    }
    if (!hasDigits) {
      throw const FormatException('Invalid SVG path number');
    }
    if (sigDigits <= 15 && fracDigits < _svgPow10.length) {
      final magnitude = fracDigits == 0
          ? mantissa.toDouble()
          : mantissa / _svgPow10[fracDigits];
      return negative ? -magnitude : magnitude;
    }
    return double.parse(data.substring(startPos, pos));
  }
}

Path _pathFromSvg(String data) {
  final scanner = _SvgPathScanner(data);
  final path = Path();
  var command = 0;
  var current = Offset.zero;
  var lastControl = Offset.zero;
  while (scanner.skipSeparators()) {
    if (scanner.isAtCommand) {
      command = scanner.readCommand();
      if (!scanner.skipSeparators()) {
        break;
      }
    }
    switch (command) {
      case 0x4D: // M
        current = Offset(scanner.readNumber(), scanner.readNumber());
        path.moveTo(current.dx, current.dy);
        break;
      case 0x6D: // m
        current += Offset(scanner.readNumber(), scanner.readNumber());
        path.moveTo(current.dx, current.dy);
        break;
      case 0x4C: // L
        current = Offset(scanner.readNumber(), scanner.readNumber());
        path.lineTo(current.dx, current.dy);
        break;
      case 0x6C: // l
        current += Offset(scanner.readNumber(), scanner.readNumber());
        path.lineTo(current.dx, current.dy);
        break;
      case 0x48: // H
        current = Offset(scanner.readNumber(), current.dy);
        path.lineTo(current.dx, current.dy);
        break;
      case 0x68: // h
        current = Offset(current.dx + scanner.readNumber(), current.dy);
        path.lineTo(current.dx, current.dy);
        break;
      case 0x56: // V
        current = Offset(current.dx, scanner.readNumber());
        path.lineTo(current.dx, current.dy);
        break;
      case 0x76: // v
        current = Offset(current.dx, current.dy + scanner.readNumber());
        path.lineTo(current.dx, current.dy);
        break;
      case 0x43: // C
        final c1 = Offset(scanner.readNumber(), scanner.readNumber());
        final c2 = Offset(scanner.readNumber(), scanner.readNumber());
        current = Offset(scanner.readNumber(), scanner.readNumber());
        lastControl = c2;
        path.cubicTo(c1.dx, c1.dy, c2.dx, c2.dy, current.dx, current.dy);
        break;
      case 0x63: // c
        final c1 = current + Offset(scanner.readNumber(), scanner.readNumber());
        final c2 = current + Offset(scanner.readNumber(), scanner.readNumber());
        current += Offset(scanner.readNumber(), scanner.readNumber());
        lastControl = c2;
        path.cubicTo(c1.dx, c1.dy, c2.dx, c2.dy, current.dx, current.dy);
        break;
      case 0x53: // S
        final c1 = current * 2 - lastControl;
        final c2 = Offset(scanner.readNumber(), scanner.readNumber());
        current = Offset(scanner.readNumber(), scanner.readNumber());
        lastControl = c2;
        path.cubicTo(c1.dx, c1.dy, c2.dx, c2.dy, current.dx, current.dy);
        break;
      case 0x73: // s
        final c1 = current * 2 - lastControl;
        final c2 = current + Offset(scanner.readNumber(), scanner.readNumber());
        current += Offset(scanner.readNumber(), scanner.readNumber());
        lastControl = c2;
        path.cubicTo(c1.dx, c1.dy, c2.dx, c2.dy, current.dx, current.dy);
        break;
      case 0x51: // Q
        final c = Offset(scanner.readNumber(), scanner.readNumber());
        current = Offset(scanner.readNumber(), scanner.readNumber());
        lastControl = c;
        path.quadraticBezierTo(c.dx, c.dy, current.dx, current.dy);
        break;
      case 0x71: // q
        final c = current + Offset(scanner.readNumber(), scanner.readNumber());
        current += Offset(scanner.readNumber(), scanner.readNumber());
        lastControl = c;
        path.quadraticBezierTo(c.dx, c.dy, current.dx, current.dy);
        break;
      default:
        return path;
    }
  }
  return path;
}

import 'dart:io';

import 'package:easysubway_mobile/core/datapack/atomic_file_replace.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('교체는 임시 파일을 대상 자리로 옮기고 임시 파일을 남기지 않는다', () async {
    final directory = await _temporaryDirectory('replace-happy-');
    final target = File('${directory.path}/current.json');
    await target.writeAsString('previous');
    final temporary = File('${target.path}.installing');
    await temporary.writeAsString('next');

    await replaceFileAtomically(temporary: temporary, target: target);

    expect(await target.readAsString(), 'next');
    expect(temporary.existsSync(), isFalse);
    expect(replacedTargetBackupFile(target).existsSync(), isFalse);
  });

  test('rename이 실패해도 대상 파일과 내용이 그대로 남는다', () async {
    // 임시 파일이 이미 사라진 상태에서 rename이 실패하는 상황(#2532).
    // delete-후-rename 폴백은 이 경로에서 대상 파일을 먼저 지워 되돌릴 수 없었다.
    final directory = await _temporaryDirectory('replace-preserve-');
    final target = File('${directory.path}/current.json');
    await target.writeAsString('previous');
    final temporary = File('${target.path}.installing');

    await expectLater(
      replaceFileAtomically(temporary: temporary, target: target),
      // 원본이 없어 실패한 교체는 대상을 옆으로 옮겨 보지도 않는다. 옮겼다 되돌리는
      // 동안 대상이 사라지는 창을 다른 isolate가 "설치 팩 없음"으로 읽는다.
      throwsA(
        isA<FileSystemException>().having(
          (error) => error.message,
          'message',
          'Missing replacement source.',
        ),
      ),
    );

    expect(target.existsSync(), isTrue);
    expect(await target.readAsString(), 'previous');
    expect(replacedTargetBackupFile(target).existsSync(), isFalse);
  });

  test('원본은 있으나 대상 상위 디렉터리가 없어 폴백 교체도 실패하면 예외를 올리고 원본을 보존한다', () async {
    final directory = await _temporaryDirectory('replace-missing-parent-');
    final temporary = File('${directory.path}/current.json.installing');
    await temporary.writeAsString('next');
    final target = File('${directory.path}/missing-dir/current.json');

    await expectLater(
      replaceFileAtomically(temporary: temporary, target: target),
      throwsA(isA<FileSystemException>()),
    );

    expect(temporary.existsSync(), isTrue);
    expect(await temporary.readAsString(), 'next');
    expect(target.existsSync(), isFalse);
  });

  test('교체 중단으로 대상이 없고 직전 파일만 남으면 되돌린다', () async {
    final directory = await _temporaryDirectory('replace-restore-');
    final target = File('${directory.path}/current.json');
    await replacedTargetBackupFile(target).writeAsString('previous');

    await restoreReplacedTarget(target);

    expect(await target.readAsString(), 'previous');
    expect(replacedTargetBackupFile(target).existsSync(), isFalse);
  });

  test('대상과 직전 파일이 함께 남아 있으면 직전 파일만 지운다', () async {
    final directory = await _temporaryDirectory('replace-stale-');
    final target = File('${directory.path}/current.json');
    await target.writeAsString('next');
    await replacedTargetBackupFile(target).writeAsString('previous');

    await restoreReplacedTarget(target);

    expect(await target.readAsString(), 'next');
    expect(replacedTargetBackupFile(target).existsSync(), isFalse);
  });

  test('uniqueTempToken은 연속 호출 시 충돌 없는 안전한 임시 토큰을 생성한다', () {
    final tokens = {for (var i = 0; i < 100; i += 1) uniqueTempToken()};
    expect(tokens, hasLength(100));
    expect(tokens, everyElement(matches(RegExp(r'^[A-Za-z0-9_-]{8,}$'))));
  });
}

Future<Directory> _temporaryDirectory(String prefix) async {
  final directory = await Directory.systemTemp.createTemp(
    'easysubway-datapack-$prefix',
  );
  addTearDown(() => directory.delete(recursive: true));
  return directory;
}

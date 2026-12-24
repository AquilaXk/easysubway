import '../../../core/l10n/l10n.dart';

final _koTrainSearchPolicyL10n = lookupAppLocalizations(const Locale('ko'));

enum TrainSearchTrainType {
  ktx('KTX'),
  ktxSancheon('KTX_SANCHEON'),
  itxMaum('ITX_MAUM'),
  itxSaemaeul('ITX_SAEMAEUL'),
  saemaeul('SAEMAEUL'),
  mugunghwa('MUGUNGHWA'),
  nuriro('NURIRO');

  const TrainSearchTrainType(this.apiValue);

  final String apiValue;

  static TrainSearchTrainType? parse(String value) {
    final normalized = value.trim().toUpperCase();
    for (final trainType in values) {
      if (trainType.apiValue == normalized) return trainType;
    }
    return null;
  }

  /// Maps legacy upstream provider/server "SRT" responses (abolished 2026-09-01)
  /// to [ktxSancheon] so former SRT trains remain visible as KTX-산천.
  static TrainSearchTrainType? parseProviderValue(String value) {
    final normalized = value.trim().toUpperCase();
    if (normalized == 'SRT') return TrainSearchTrainType.ktxSancheon;
    return parse(normalized);
  }
}

abstract final class TrainSearchScopePolicy {
  static List<T> retainSupported<T>(
    Iterable<T> rows,
    String Function(T row) trainType,
  ) => rows
      .where((row) => TrainSearchTrainType.parse(trainType(row)) != null)
      .toList(growable: false);
}

extension TrainSearchTrainTypeLabel on TrainSearchTrainType {
  String get labelKo => labelOf(_koTrainSearchPolicyL10n);

  String labelOf(AppLocalizations l10n) => switch (this) {
    TrainSearchTrainType.ktx => l10n.trainTypeKtx,
    TrainSearchTrainType.ktxSancheon => l10n.trainTypeKtxSancheon,
    TrainSearchTrainType.itxMaum => l10n.trainTypeItxMaum,
    TrainSearchTrainType.itxSaemaeul => l10n.trainTypeItxSaemaeul,
    TrainSearchTrainType.saemaeul => l10n.trainTypeSaemaeul,
    TrainSearchTrainType.mugunghwa => l10n.trainTypeMugunghwa,
    TrainSearchTrainType.nuriro => l10n.trainTypeNuriro,
  };
}

package com.easysubway.route.application.service;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** 거리비례 지하철 운임 규칙과 역-노선 구역 매핑. */
public final class SubwayFareTable {

	private static final SubwayFareTable EMPTY = new SubwayFareTable(
		Map.of(), Map.of(), Map.of(), Map.of());

	private final Map<String, Zone> zones;
	private final Map<String, Rule> rulesByZone;
	private final Map<String, Map<String, Discount>> discountsByZone;
	private final Map<String, String> stationLineZones;

	private SubwayFareTable(
		Map<String, Zone> zones,
		Map<String, Rule> rulesByZone,
		Map<String, Map<String, Discount>> discountsByZone,
		Map<String, String> stationLineZones
	) {
		this.zones = Map.copyOf(zones);
		this.rulesByZone = Map.copyOf(rulesByZone);
		var copiedDiscounts = new LinkedHashMap<String, Map<String, Discount>>();
		for (var entry : discountsByZone.entrySet()) {
			copiedDiscounts.put(entry.getKey(), Map.copyOf(entry.getValue()));
		}
		this.discountsByZone = Map.copyOf(copiedDiscounts);
		this.stationLineZones = Map.copyOf(stationLineZones);
	}

	public static SubwayFareTable empty() {
		return EMPTY;
	}

	public static SubwayFareTable of(
		List<Zone> zones,
		List<Rule> rules,
		List<Discount> discounts,
		Map<StationLineKey, String> stationZones
	) {
		Objects.requireNonNull(zones, "zones");
		Objects.requireNonNull(rules, "rules");
		Objects.requireNonNull(discounts, "discounts");
		Objects.requireNonNull(stationZones, "stationZones");
		var zoneById = new LinkedHashMap<String, Zone>();
		for (Zone zone : zones) {
			if (zoneById.put(zone.id(), zone) != null) {
				throw new IllegalArgumentException("duplicate fare zone id: " + zone.id());
			}
		}
		var ruleByZone = new LinkedHashMap<String, Rule>();
		for (Rule rule : rules) {
			if (!zoneById.containsKey(rule.zoneId())) {
				throw new IllegalArgumentException("fare rule references missing zone: " + rule.zoneId());
			}
			if (ruleByZone.put(rule.zoneId(), rule) != null) {
				throw new IllegalArgumentException("duplicate fare rule for zone: " + rule.zoneId());
			}
		}
		var discountsByZone = new LinkedHashMap<String, Map<String, Discount>>();
		for (Discount discount : discounts) {
			if (!zoneById.containsKey(discount.zoneId())) {
				throw new IllegalArgumentException("fare discount references missing zone: " + discount.zoneId());
			}
			var byRider = discountsByZone.computeIfAbsent(discount.zoneId(), ignored -> new HashMap<>());
			if (byRider.put(discount.riderType(), discount) != null) {
				throw new IllegalArgumentException(
					"duplicate fare discount rider type: " + discount.zoneId() + "/" + discount.riderType());
			}
		}
		var zonesByStationLine = new LinkedHashMap<String, String>();
		for (var entry : stationZones.entrySet()) {
			if (!zoneById.containsKey(entry.getValue())) {
				throw new IllegalArgumentException("station fare zone references missing zone: " + entry.getValue());
			}
			zonesByStationLine.put(key(entry.getKey().stationId(), entry.getKey().lineId()), entry.getValue());
		}
		return new SubwayFareTable(zoneById, ruleByZone, discountsByZone, zonesByStationLine);
	}

	public String zoneFor(String stationId, String lineId) {
		if (stationId == null || lineId == null) return null;
		return stationLineZones.get(key(stationId, lineId));
	}

	public Estimate estimate(String zoneId, int distanceMeters) {
		if (zoneId == null || distanceMeters <= 0) return null;
		Zone zone = zones.get(zoneId);
		Rule rule = rulesByZone.get(zoneId);
		if (zone == null || rule == null || zone.sourceId() == null || zone.sourceId().isBlank()) return null;
		int extraDistance = Math.max(0, distanceMeters - rule.baseDistanceMeters());
		if (extraDistance > 0 && rule.additionalSteps().isEmpty()) return null;
		var discounts = discountsByZone.getOrDefault(zoneId, Map.of());
		Discount youth = discounts.get("YOUTH");
		Discount child = discounts.get("CHILD");
		long adultCard = rule.baseCardFare();
		long adultCash = rule.baseCashFare();
		long youthCard = youth != null && youth.cardFare() != null ? youth.cardFare() : adultCard;
		long youthCash = youth != null && youth.cashFare() != null ? youth.cashFare() : adultCash;
		long childCard = child != null && child.cardFare() != null ? child.cardFare() : adultCard;
		long childCash = child != null && child.cashFare() != null ? child.cashFare() : adultCash;
		long remaining = extraDistance;
		for (int index = 0; index < rule.additionalSteps().size() && remaining > 0; index += 1) {
			AdditionalStep step = rule.additionalSteps().get(index);
			if (step.distanceMeters() <= 0) return null;
			boolean lastStep = index == rule.additionalSteps().size() - 1;
			long chargedDistance = lastStep ? remaining : Math.min(remaining, step.distanceMeters());
			long units = (chargedDistance + step.distanceMeters() - 1) / step.distanceMeters();
			adultCard += units * step.cardFare();
			adultCash += units * step.cashFare();
			youthCard += units * (step.youthCardFare() != null ? step.youthCardFare() : step.cardFare());
			youthCash += units * (step.youthCashFare() != null ? step.youthCashFare() : step.cashFare());
			childCard += units * (step.childCardFare() != null ? step.childCardFare() : step.cardFare());
			childCash += units * (step.childCashFare() != null ? step.childCashFare() : step.cashFare());
			remaining -= chargedDistance;
		}
		if (remaining > 0) return null;
		return new Estimate(
			Math.toIntExact(adultCard), Math.toIntExact(adultCash),
			Math.toIntExact(youthCard), Math.toIntExact(youthCash),
			Math.toIntExact(childCard), Math.toIntExact(childCash),
			List.of(zone.sourceId()));
	}

	private static String key(String stationId, String lineId) {
		return stationId + "\u0000" + lineId;
	}

	public record StationLineKey(String stationId, String lineId) {
		public StationLineKey {
			Objects.requireNonNull(stationId, "stationId");
			Objects.requireNonNull(lineId, "lineId");
		}
	}

	public record Zone(String id, String sourceId) {
		public Zone {
			if (id == null || id.isBlank()) throw new IllegalArgumentException("zone id must not be blank");
		}
	}

	public record Rule(
		String id,
		String zoneId,
		int baseCardFare,
		int baseCashFare,
		int baseDistanceMeters,
		List<AdditionalStep> additionalSteps
	) {
		public Rule {
			if (id == null || id.isBlank()) throw new IllegalArgumentException("rule id must not be blank");
			if (zoneId == null || zoneId.isBlank()) throw new IllegalArgumentException("rule zoneId must not be blank");
			if (baseCardFare < 0 || baseCashFare < 0 || baseDistanceMeters < 0) {
				throw new IllegalArgumentException("fare rule amounts must not be negative");
			}
			additionalSteps = List.copyOf(Objects.requireNonNull(additionalSteps, "additionalSteps"));
		}
	}

	public record AdditionalStep(
		int distanceMeters,
		int cardFare,
		int cashFare,
		Integer youthCardFare,
		Integer youthCashFare,
		Integer childCardFare,
		Integer childCashFare
	) {
		public AdditionalStep {
			if (distanceMeters <= 0) throw new IllegalArgumentException("step distance must be positive");
			if (cardFare < 0 || cashFare < 0) {
				throw new IllegalArgumentException("step fare must not be negative");
			}
			if ((youthCardFare != null && youthCardFare < 0) || (youthCashFare != null && youthCashFare < 0)
				|| (childCardFare != null && childCardFare < 0) || (childCashFare != null && childCashFare < 0)) {
				throw new IllegalArgumentException("step rider fare must not be negative");
			}
		}

		public AdditionalStep(int distanceMeters, int cardFare, int cashFare) {
			this(distanceMeters, cardFare, cashFare, null, null, null, null);
		}
	}

	public record Discount(String zoneId, String riderType, Integer cardFare, Integer cashFare) {
		public Discount {
			if (zoneId == null || zoneId.isBlank()) throw new IllegalArgumentException("discount zoneId must not be blank");
			if (riderType == null || riderType.isBlank()) throw new IllegalArgumentException("discount riderType must not be blank");
			if ((cardFare != null && cardFare < 0) || (cashFare != null && cashFare < 0)) {
				throw new IllegalArgumentException("discount fare must not be negative");
			}
		}
	}

	public record Estimate(
		int adultCardWon,
		int adultCashWon,
		int youthCardWon,
		int youthCashWon,
		int childCardWon,
		int childCashWon,
		List<String> sourceSnapshotIds
	) {
		public Estimate {
			sourceSnapshotIds = List.copyOf(Objects.requireNonNull(sourceSnapshotIds, "sourceSnapshotIds"));
		}
	}
}

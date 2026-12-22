package com.easysubway.route.application.service;

import java.util.Collections;
import java.util.Map;
import java.util.Objects;

/** 경로 운임 계산에 쓰는 공식 O-D 인용과 지하철 거리비례 규칙 원천 묶음. */
public final class FareCatalog {

	private final Map<String, OfficialFareQuote> quotes;
	private final SubwayFareTable subwayFareTable;
	private final SubwayDistanceTable subwayDistances;

	public FareCatalog(
		Map<String, OfficialFareQuote> quotes,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances
	) {
		this.quotes = Objects.requireNonNull(quotes, "quotes");
		this.subwayFareTable = Objects.requireNonNull(subwayFareTable, "subwayFareTable");
		this.subwayDistances = Objects.requireNonNull(subwayDistances, "subwayDistances");
	}

	public static FareCatalog quotesOnly(Map<String, OfficialFareQuote> quotes) {
		return new FareCatalog(quotes, SubwayFareTable.empty(), SubwayDistanceTable.empty());
	}

	public Map<String, OfficialFareQuote> quotes() {
		return Collections.unmodifiableMap(quotes);
	}

	public SubwayFareTable subwayFareTable() {
		return subwayFareTable;
	}

	public SubwayDistanceTable subwayDistances() {
		return subwayDistances;
	}

	public OfficialFareQuote quote(String originStationId, String destinationStationId) {
		if (originStationId == null || destinationStationId == null) return null;
		if (quotes instanceof BitPackedOdFareStore store) {
			return store.getQuote(originStationId, destinationStationId);
		}
		return quotes.get(OfficialFareQuote.fareKey(originStationId, destinationStationId));
	}
}

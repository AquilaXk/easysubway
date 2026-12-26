package com.easysubway.route.application.service;

import java.util.Collections;
import java.util.Map;
import java.util.Objects;

/** 경로 운임 계산에 쓰는 공식 O-D 인용과 지하철 거리비례 규칙 원천 묶음. */
public final class FareCatalog {

	private final Map<String, OfficialFareQuote> quotes;
	private final Map<String, OfficialFareQuote> itxQuotes;
	private final SubwayFareTable subwayFareTable;
	private final SubwayDistanceTable subwayDistances;

	public FareCatalog(
		Map<String, OfficialFareQuote> quotes,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances
	) {
		this(quotes, null, subwayFareTable, subwayDistances);
	}

	public FareCatalog(
		Map<String, OfficialFareQuote> quotes,
		Map<String, OfficialFareQuote> itxQuotes,
		SubwayFareTable subwayFareTable,
		SubwayDistanceTable subwayDistances
	) {
		this.quotes = Objects.requireNonNull(quotes, "quotes");
		this.itxQuotes = itxQuotes == null ? null : Map.copyOf(itxQuotes);
		this.subwayFareTable = Objects.requireNonNull(subwayFareTable, "subwayFareTable");
		this.subwayDistances = Objects.requireNonNull(subwayDistances, "subwayDistances");
	}

	public static FareCatalog quotesOnly(Map<String, OfficialFareQuote> quotes) {
		return new FareCatalog(quotes, null, SubwayFareTable.empty(), SubwayDistanceTable.empty());
	}

	public Map<String, OfficialFareQuote> quotes() {
		return Collections.unmodifiableMap(quotes);
	}

	public Map<String, OfficialFareQuote> itxQuotes() {
		return itxQuotes == null ? Map.of() : itxQuotes;
	}

	public SubwayFareTable subwayFareTable() {
		return subwayFareTable;
	}

	public SubwayDistanceTable subwayDistances() {
		return subwayDistances;
	}

	public OfficialFareQuote quote(String originStationId, String destinationStationId) {
		return lookup(quotes, originStationId, destinationStationId);
	}

	/** 지하철(SUBWAY) 구간 전용 공식 O-D 인용을 조회한다. ITX-청춘 인용은 절대 반환하지 않는다. */
	public OfficialFareQuote subwayQuote(String originStationId, String destinationStationId) {
		OfficialFareQuote quote = lookup(quotes, originStationId, destinationStationId);
		return quote != null && !quote.isItxCheongchun() ? quote : null;
	}

	/** ITX-청춘(ITX_CHEONGCHUN) 구간 전용 공식 O-D 인용을 조회한다. 일반 지하철 인용은 절대 반환하지 않는다. */
	public OfficialFareQuote itxQuote(String originStationId, String destinationStationId) {
		if (itxQuotes != null) {
			OfficialFareQuote quote = lookup(itxQuotes, originStationId, destinationStationId);
			if (quote != null) {
				return quote.isItxCheongchun() ? quote : null;
			}
		}
		OfficialFareQuote fallback = lookup(quotes, originStationId, destinationStationId);
		return fallback != null && fallback.isItxCheongchun() ? fallback : null;
	}

	private static OfficialFareQuote lookup(
		Map<String, OfficialFareQuote> store,
		String originStationId,
		String destinationStationId
	) {
		if (originStationId == null || destinationStationId == null) return null;
		if (store instanceof BitPackedOdFareStore packed) {
			return packed.getQuote(originStationId, destinationStationId);
		}
		return store.get(OfficialFareQuote.fareKey(originStationId, destinationStationId));
	}
}

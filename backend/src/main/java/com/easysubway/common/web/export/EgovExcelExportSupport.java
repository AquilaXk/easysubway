package com.easysubway.common.web.export;

import com.easysubway.common.egov.EgovOperationalProperties;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.egovframe.rte.fdl.excel.util.AbstractPOIExcelView;
import org.egovframe.rte.fdl.filehandling.EgovFileUtil;
import org.egovframe.rte.fdl.string.EgovStringUtil;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 관리자·운영기관 내보내기용 공용 xlsx 지원 클래스.
 *
 * <p>eGovFrame fdl-excel의 {@link AbstractPOIExcelView}(POI XSSF 기반 Excel 렌더)를 확장해
 * 헤더+행 데이터를 xlsx 바이트로 변환한다. eGov excel 타입은 이 파일에만 둔다(컨트롤러는 이 지원
 * 클래스만 경유, eGov 직접 import 금지). 셀 값은 호출부가 각자의 CSV와 동일한 데이터 정책으로
 * 구성해 넘기며, 수식 주입(CWE-1236) 방어와 행 수 상한({@link EgovOperationalProperties#excelMaxExportRows()})
 * 을 함께 강제한다.
 */
@Component
public class EgovExcelExportSupport extends AbstractPOIExcelView {

	/** in-memory 렌더 하드 방어 상한. 초과 시 발번을 거부한다(상한 초과 시 실패). */
	public static final int MAX_EXPORT_ROWS = 50_000;
	private static final int MAX_SHEET_NAME_LENGTH = 31;
	private static final String DEFAULT_SHEET_NAME = "export";
	private static final String FORMULA_PREFIX_CHARS = "=+-@\t\r\n";

	private final int explicitMaxExportRows;
	private final ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider;

	public EgovExcelExportSupport() {
		this.explicitMaxExportRows = MAX_EXPORT_ROWS;
		this.operationalPropertiesProvider = null;
	}

	@Autowired
	public EgovExcelExportSupport(ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider) {
		this.explicitMaxExportRows = -1;
		this.operationalPropertiesProvider = operationalPropertiesProvider;
	}

	public EgovExcelExportSupport(int maxExportRows) {
		this.explicitMaxExportRows = Math.min(Math.max(maxExportRows, 1), MAX_EXPORT_ROWS);
		this.operationalPropertiesProvider = null;
	}

	public int maxExportRows() {
		if (explicitMaxExportRows > 0) {
			return explicitMaxExportRows;
		}
		EgovOperationalProperties properties = operationalPropertiesProvider == null
			? null
			: operationalPropertiesProvider.getIfAvailable();
		int limit = properties == null ? MAX_EXPORT_ROWS : properties.excelMaxExportRows();
		return Math.min(Math.max(limit, 1), MAX_EXPORT_ROWS);
	}

	/**
	 * 헤더 1행 + 데이터 행들을 하나의 시트로 렌더해 xlsx 바이트를 반환한다.
	 *
	 * @param sheetName 시트 이름
	 * @param header 헤더 셀 값
	 * @param rows 행별 셀 값(호출부 CSV와 동일 데이터 정책으로 이미 구성됨)
	 * @return xlsx 바이트
	 */
	public byte[] toXlsx(String sheetName, List<String> header, List<List<String>> rows) {
		int maxRows = maxExportRows();
		if (rows.size() > maxRows) {
			throw new IllegalArgumentException(
				"내보내기 행 수 상한(" + maxRows + ")을 초과했습니다: " + rows.size());
		}
		try (XSSFWorkbook workbook = new XSSFWorkbook();
			ByteArrayOutputStream out = new ByteArrayOutputStream()) {
			writeSheet(workbook, sheetName, header, rows);
			workbook.write(out);
			return out.toByteArray();
		} catch (IOException exception) {
			throw new IllegalStateException("xlsx 내보내기 생성에 실패했습니다.", exception);
		}
	}

	/**
	 * Neutralizes spreadsheet formula injection (CWE-1236) idempotently.
	 * Values already prefixed with {@code '} are left unchanged.
	 */
	public static String sanitizeFormulaCell(String value) {
		String nonNull = EgovStringUtil.null2void(value);
		if (nonNull.isEmpty()) {
			return "";
		}
		if (FORMULA_PREFIX_CHARS.indexOf(nonNull.charAt(0)) >= 0) {
			return "'" + nonNull;
		}
		return nonNull;
	}

	/**
	 * Sanitizes an Excel sheet name using eGovFrame string utilities (removes forbidden
	 * characters {@code : \ / ? * [ ]} and truncates to the 31-character OOXML limit).
	 */
	public static String sanitizeSheetName(String rawName) {
		String candidate = EgovStringUtil.null2void(rawName).trim();
		if (candidate.isEmpty()) {
			return DEFAULT_SHEET_NAME;
		}
		String cleaned = candidate.replaceAll("[:\\\\/?*\\[\\]]", "_").trim();
		if (cleaned.isEmpty()) {
			return DEFAULT_SHEET_NAME;
		}
		return cleaned.length() <= MAX_SHEET_NAME_LENGTH
			? cleaned
			: cleaned.substring(0, MAX_SHEET_NAME_LENGTH);
	}

	/**
	 * Builds a safe download filename using eGovFrame {@link EgovFileUtil} filename/extension helpers.
	 */
	public static String sanitizeExportFilename(String rawFilename, String defaultExtension) {
		String trimmed = EgovStringUtil.null2void(rawFilename).trim();
		String ext = EgovStringUtil.null2void(defaultExtension).replaceAll("[^A-Za-z0-9]", "");
		if (ext.isEmpty()) {
			ext = "xlsx";
		}
		if (trimmed.isEmpty()) {
			return "export." + ext;
		}
		String stripped = EgovStringUtil.null2void(EgovFileUtil.stripFilename(trimmed));
		String safeBase = stripped.replaceAll("[^A-Za-z0-9._-]", "_");
		if (safeBase.isEmpty() || ".".equals(safeBase) || "..".equals(safeBase)) {
			safeBase = "export";
		}
		String existingExt = EgovStringUtil.null2void(EgovFileUtil.getFileExtension(trimmed))
			.replaceAll("[^A-Za-z0-9]", "");
		String finalExt = existingExt.isEmpty() ? ext : existingExt;
		return safeBase + "." + finalExt;
	}

	@Override
	@SuppressWarnings("unchecked")
	protected void buildExcelDocument(
		Map<String, Object> model,
		XSSFWorkbook workbook,
		HttpServletRequest request,
		HttpServletResponse response
	) {
		writeSheet(
			workbook,
			(String) model.getOrDefault("sheetName", DEFAULT_SHEET_NAME),
			(List<String>) model.getOrDefault("header", List.of()),
			(List<List<String>>) model.getOrDefault("rows", List.of())
		);
	}

	private void writeSheet(XSSFWorkbook workbook, String sheetName, List<String> header, List<List<String>> rows) {
		XSSFSheet sheet = workbook.createSheet(sanitizeSheetName(sheetName));
		for (int column = 0; column < header.size(); column++) {
			setText(getCell(sheet, 0, column), sanitizeFormulaCell(header.get(column)));
		}
		for (int rowIndex = 0; rowIndex < rows.size(); rowIndex++) {
			List<String> row = rows.get(rowIndex);
			for (int column = 0; column < row.size(); column++) {
				setText(getCell(sheet, rowIndex + 1, column), sanitizeFormulaCell(row.get(column)));
			}
		}
	}
}

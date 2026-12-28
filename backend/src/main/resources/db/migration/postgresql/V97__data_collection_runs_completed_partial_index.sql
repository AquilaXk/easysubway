-- data_collection_runs 최신 완료 실행 조회(source = ?, status = 'COMPLETED', completed_at DESC, run_id DESC)용
-- 부분 인덱스. V85 전체 인덱스는 다른 상태 조회까지 지원하므로 유지한다.
CREATE INDEX CONCURRENTLY idx_data_collection_runs_completed_partial
    ON data_collection_runs (source, completed_at DESC)
    WHERE status = 'COMPLETED';

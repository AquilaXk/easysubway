-- V85 idx_service_notice_unpublished_published는 unpublished_at을 선두 키로 두어
-- 게시 중단 행까지 인덱싱한다. JdbcServiceNoticeRepository.findActiveAt의
-- unpublished_at IS NULL 조건에 맞는 부분 인덱스로 대체한다.
CREATE INDEX CONCURRENTLY idx_service_notice_unpublished_published_partial
    ON service_notice (published_at DESC, expires_at)
    WHERE unpublished_at IS NULL;

DROP INDEX CONCURRENTLY IF EXISTS idx_service_notice_unpublished_published;

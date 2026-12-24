-- V85 idx_user_activity_events_user_occurred는 user_id 선행이라
-- 시간 범위 집계에 쓰이지 않는다. V1 idx_user_activity_events_occurred가 같은 조회를 지원한다.
DROP INDEX CONCURRENTLY IF EXISTS idx_user_activity_events_user_occurred;

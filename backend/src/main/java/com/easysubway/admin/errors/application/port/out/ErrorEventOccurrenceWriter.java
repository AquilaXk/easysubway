package com.easysubway.admin.errors.application.port.out;

import com.easysubway.admin.errors.domain.ErrorEvent;

public interface ErrorEventOccurrenceWriter {

	void upsertOccurrence(ErrorEvent event);
}

package com.easysubway.realtime.application;

import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import java.util.List;

public interface TrainCongestionProvider {
	List<TrainCongestionTrain> fetchLine(TrainCongestionLine line);
}

package com.easysubway.route.application.service;

import java.util.Arrays;

/**
 * #462: 하한 Dijkstra의 역 우선순위 큐. 키는 거리 배열 값이고 역마다 한 칸만 두며, 거리가 줄면 그 칸의 위치를
 * 고친다(decrease-key). 꺼낸 역의 거리가 다시 줄면 다시 넣는다. 원시 배열만 쓰므로 완화마다 객체를 만들지 않고,
 * 큐 크기는 역 수를 넘지 않는다. 최단 거리는 꺼내는 순서(동률 순서)와 무관하게 같다.
 */
final class RaptorStationHeap {
	private final int[] distance;
	private final int[] heap;
	private final int[] position;
	private int size;

	RaptorStationHeap(int[] distance) {
		this.distance = distance;
		this.heap = new int[distance.length];
		this.position = new int[distance.length];
		Arrays.fill(position, -1);
	}

	boolean isEmpty() {
		return size == 0;
	}

	/** {@code distance[station]}이 줄었을 때 부른다. 큐에 없으면 넣는다. */
	void decreased(int station) {
		int index = position[station];
		siftUp(index < 0 ? size++ : index, station);
	}

	int poll() {
		int top = heap[0];
		position[top] = -1;
		size -= 1;
		if (size > 0) siftDown(heap[size]);
		return top;
	}

	private void siftUp(int start, int station) {
		int key = distance[station];
		int index = start;
		while (index > 0) {
			int parent = (index - 1) >>> 1;
			int other = heap[parent];
			if (distance[other] <= key) break;
			heap[index] = other;
			position[other] = index;
			index = parent;
		}
		heap[index] = station;
		position[station] = index;
	}

	private void siftDown(int station) {
		int key = distance[station];
		int index = 0;
		int half = size >>> 1;
		while (index < half) {
			int child = 2 * index + 1;
			if (child + 1 < size && distance[heap[child + 1]] < distance[heap[child]]) child += 1;
			int other = heap[child];
			if (key <= distance[other]) break;
			heap[index] = other;
			position[other] = index;
			index = child;
		}
		heap[index] = station;
		position[station] = index;
	}
}

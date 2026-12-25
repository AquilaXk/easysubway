package com.easysubway.support;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.extension.AfterEachCallback;
import org.junit.jupiter.api.extension.BeforeEachCallback;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.util.AopTestUtils;

/**
 * {@code @SpringBootTest} 컨텍스트를 재사용하면서도 {@code InMemory*} 저장소 상태를
 * 메서드 단위로 초기 스냅샷(시드 포함)으로 되돌리는 테스트 전용 JUnit 5 확장.
 */
public final class InMemoryTestStateResetExtension implements BeforeEachCallback, AfterEachCallback {

	private static final Map<ApplicationContext, List<FieldSnapshot>> SNAPSHOTS_BY_CONTEXT =
		Collections.synchronizedMap(new WeakHashMap<>());

	@Override
	public void beforeEach(ExtensionContext context) {
		ApplicationContext applicationContext = SpringExtension.getApplicationContext(context);
		restore(applicationContext);
	}

	@Override
	public void afterEach(ExtensionContext context) {
		ApplicationContext applicationContext = SpringExtension.getApplicationContext(context);
		restore(applicationContext);
	}

	static void restore(ApplicationContext applicationContext) {
		List<FieldSnapshot> snapshots = getOrCaptureSnapshots(applicationContext);
		for (FieldSnapshot snapshot : snapshots) {
			snapshot.restore();
		}
	}

	private static List<FieldSnapshot> getOrCaptureSnapshots(ApplicationContext applicationContext) {
		synchronized (SNAPSHOTS_BY_CONTEXT) {
			List<FieldSnapshot> existing = SNAPSHOTS_BY_CONTEXT.get(applicationContext);
			if (existing != null) {
				return existing;
			}
			List<FieldSnapshot> captured = captureContextSnapshots(applicationContext);
			SNAPSHOTS_BY_CONTEXT.put(applicationContext, captured);
			return captured;
		}
	}

	private static List<FieldSnapshot> captureContextSnapshots(ApplicationContext applicationContext) {
		Set<Object> seenBeans = Collections.newSetFromMap(new IdentityHashMap<>());
		List<FieldSnapshot> snapshots = new ArrayList<>();
		for (String beanName : applicationContext.getBeanDefinitionNames()) {
			if (!applicationContext.isSingleton(beanName)) {
				continue;
			}
			Object bean;
			try {
				bean = applicationContext.getBean(beanName);
			} catch (RuntimeException ignored) {
				continue;
			}
			Object target = AopTestUtils.getUltimateTargetObject(bean);
			if (!seenBeans.add(target)) {
				continue;
			}
			Class<?> targetClass = target.getClass();
			String packageName = targetClass.getPackageName();
			if (!packageName.startsWith("com.easysubway.") || !targetClass.getSimpleName().startsWith("InMemory")) {
				continue;
			}
			captureBeanFields(target, targetClass, snapshots);
		}
		return List.copyOf(snapshots);
	}

	private static void captureBeanFields(Object bean, Class<?> beanClass, List<FieldSnapshot> snapshots) {
		for (Class<?> type = beanClass; type != null && type != Object.class; type = type.getSuperclass()) {
			for (Field field : type.getDeclaredFields()) {
				if (Modifier.isStatic(field.getModifiers())) {
					continue;
				}
				field.setAccessible(true);
				Object value;
				try {
					value = field.get(bean);
				} catch (IllegalAccessException exception) {
					throw new IllegalStateException("Failed to inspect field " + field, exception);
				}
				if (value == null) {
					continue;
				}
				FieldSnapshot snapshot = snapshotFieldValue(bean, value);
				if (snapshot != null) {
					snapshots.add(snapshot);
				}
			}
		}
	}

	@SuppressWarnings("unchecked")
	private static FieldSnapshot snapshotFieldValue(Object owner, Object value) {
		if (value instanceof AtomicLong atomicLong) {
			long initial = atomicLong.get();
			return () -> atomicLong.set(initial);
		}
		if (value instanceof AtomicInteger atomicInteger) {
			int initial = atomicInteger.get();
			return () -> atomicInteger.set(initial);
		}
		if (value instanceof Map<?, ?> rawMap) {
			if (isUnmodifiable(rawMap)) {
				return null;
			}
			Map<Object, Object> targetMap = (Map<Object, Object>) rawMap;
			Map<Object, Object> initialCopy = copyMap(targetMap);
			return () -> {
				synchronized (owner) {
					targetMap.clear();
					for (Map.Entry<Object, Object> entry : initialCopy.entrySet()) {
						targetMap.put(entry.getKey(), cloneNestedValue(entry.getValue()));
					}
				}
			};
		}
		if (value instanceof Collection<?> rawCollection) {
			if (isUnmodifiable(rawCollection)) {
				return null;
			}
			Collection<Object> targetCollection = (Collection<Object>) rawCollection;
			List<Object> initialCopy = new ArrayList<>(targetCollection);
			return () -> {
				synchronized (owner) {
					targetCollection.clear();
					targetCollection.addAll(initialCopy);
				}
			};
		}
		return null;
	}

	private static boolean isUnmodifiable(Object value) {
		String className = value.getClass().getName();
		return className.contains("ImmutableCollections")
			|| className.contains("Unmodifiable")
			|| className.contains("EmptyList")
			|| className.contains("EmptyMap")
			|| className.contains("EmptySet")
			|| className.contains("Singleton");
	}

	private static Map<Object, Object> copyMap(Map<Object, Object> source) {
		Map<Object, Object> copy = new LinkedHashMap<>(source.size());
		for (Map.Entry<Object, Object> entry : source.entrySet()) {
			copy.put(entry.getKey(), cloneNestedValue(entry.getValue()));
		}
		return copy;
	}

	@SuppressWarnings("unchecked")
	private static Object cloneNestedValue(Object value) {
		if (value == null || isUnmodifiable(value)) {
			return value;
		}
		if (value instanceof Map<?, ?> map) {
			Map<Object, Object> nested = map instanceof ConcurrentHashMap<?, ?>
				? new ConcurrentHashMap<>(map.size())
				: new LinkedHashMap<>(map.size());
			for (Map.Entry<?, ?> entry : map.entrySet()) {
				nested.put(entry.getKey(), cloneNestedValue(entry.getValue()));
			}
			return nested;
		}
		if (value instanceof Set<?> set) {
			Set<Object> nested = new LinkedHashSet<>(set.size());
			nested.addAll(set);
			return nested;
		}
		if (value instanceof CopyOnWriteArrayList<?> list) {
			return new CopyOnWriteArrayList<>(list);
		}
		if (value instanceof List<?> list) {
			return new ArrayList<>(list);
		}
		return value;
	}

	@FunctionalInterface
	private interface FieldSnapshot {
		void restore();
	}
}

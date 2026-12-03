/**
 * Runs the Android project's Gradle wrapper with the given tasks, on Windows (gradlew.bat) and macOS/Linux (gradlew).
 *   node scripts/gradle.mjs assembleDebug     → android/app/build/outputs/apk/debug/app-debug.apk
 *   node scripts/gradle.mjs bundleRelease     → android/app/build/outputs/bundle/release/app-release.aab
 * Gradle needs JDK 21 (JAVA_HOME) and the Android SDK (ANDROID_HOME, or sdk.dir in android/local.properties).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const android = fileURLToPath(new URL('../android/', import.meta.url));
const windows = process.platform === 'win32';
const result = spawnSync(windows ? 'gradlew.bat' : './gradlew', process.argv.slice(2), { cwd: android, stdio: 'inherit', shell: windows });
process.exit(result.status ?? 1);

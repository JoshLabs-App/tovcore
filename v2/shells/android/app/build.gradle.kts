import java.io.File
import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 正式包签名配置：默认 ~/.config/android/tovcore-release.properties；TOVCORE_RELEASE_PROPS 可换路径（测试 / 临时出包用）
val releaseProps = System.getenv("TOVCORE_RELEASE_PROPS")?.takeIf { it.isNotBlank() }?.let { File(it) }
    ?: File(System.getProperty("user.home"), ".config/android/tovcore-release.properties")

android {
    namespace = "com.tovcore.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.tovcore.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 76
        versionName = "2.1.13"
    }

    signingConfigs {
        if (releaseProps.exists()) {
            create("release") {
                val p = Properties()
                FileInputStream(releaseProps).use { p.load(it) }
                storeFile = p.getProperty("storeFile")?.let { file(it) }
                storePassword = p.getProperty("storePassword")
                keyAlias = p.getProperty("keyAlias")
                keyPassword = p.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // H3：正式包缺签名配置就失败，不退回调试签名（调试签名的包老用户装不上更新）；缺失检查见文件末尾 taskGraph 钩子
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    androidResources {
        noCompress += listOf("gz", "pack", "bin")
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-datasource:1.5.1")
    implementation("androidx.media3:media3-session:1.5.1")
}

// H3：只在真的要出正式包（assemble / bundle / package / install 的 Release 任务进了任务图）时校验；调试包、Lint、同步等不受影响。
gradle.taskGraph.whenReady {
    val wantsRelease = allTasks.any {
        it.project == project && Regex("^(assemble|bundle|package|install)Release.*").matches(it.name)
    }
    if (!wantsRelease) return@whenReady
    val cfg = android.signingConfigs.findByName("release")
        ?: throw GradleException(
            "正式包缺签名配置：找不到 ${releaseProps.path}。不退回调试签名；请把 tovcore-release.jks / .properties 放到 ~/Desktop/APP/00/android/（~/.config/android 指向这里）。"
        )
    val missing = listOf("storeFile" to cfg.storeFile?.path, "storePassword" to cfg.storePassword, "keyAlias" to cfg.keyAlias, "keyPassword" to cfg.keyPassword)
        .filter { it.second.isNullOrBlank() }.map { it.first }
    if (missing.isNotEmpty()) throw GradleException("正式包签名配置不完整，缺：${missing.joinToString("、")}（${releaseProps.path}）")
    if (cfg.storeFile?.exists() != true) throw GradleException("正式包签名文件不存在：${cfg.storeFile}")
}

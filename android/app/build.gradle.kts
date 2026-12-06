import java.io.ByteArrayOutputStream
import java.util.Properties

plugins {
    id("com.android.application")
}

// The game's runtime files, taken from the checkout this project sits in. Only files tracked by git are
// bundled; design notes, tests, tools, the site's download page and this project stay out of the APK.
val webPaths = listOf("index.html", "client.js", "style.css", "src")

abstract class BundleWebFiles : DefaultTask() {
    @get:Internal
    abstract val repoRoot: DirectoryProperty

    @get:Input
    abstract val paths: ListProperty<String>

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun bundle() {
        val root = repoRoot.get().asFile
        val git = ProcessBuilder(listOf("git", "-C", root.path, "ls-files", "-z", "--cached", "--") + paths.get())
            .redirectError(ProcessBuilder.Redirect.INHERIT)
            .start()
        val listing = ByteArrayOutputStream().also { git.inputStream.copyTo(it) }.toString(Charsets.UTF_8)
        if (git.waitFor() != 0) throw GradleException("git ls-files failed in $root; the web files are taken from a git checkout")
        val files = listing.split('\u0000').filter { it.isNotEmpty() }
        if ("index.html" !in files) throw GradleException("index.html is not tracked by git in $root")
        val out = outputDir.get().asFile
        out.deleteRecursively()
        for (rel in files) {
            val src = root.resolve(rel)
            if (!src.isFile) throw GradleException("tracked web file $rel is missing from the working tree")
            src.copyTo(out.resolve(rel), overwrite = true)
        }
        logger.lifecycle("Bundled ${files.size} tracked web files from $root")
    }
}

val bundleWebFiles = tasks.register<BundleWebFiles>("bundleWebFiles") {
    repoRoot.set(rootProject.layout.projectDirectory.dir(".."))
    paths.set(webPaths)
    // The file list comes from git at execution time, so the task always runs; it copies a few hundred KB.
    outputs.upToDateWhen { false }
}

// Release signing: the owner's keystore lives outside the repository. Never fall back to the debug key.
val signingFile = (System.getenv("BRINE_AND_BRASS_SIGNING")?.takeIf { it.isNotBlank() }
    ?: "${System.getProperty("user.home")}/.config/brine-and-brass/signing.properties").let(::File)
val signing = Properties().apply { if (signingFile.isFile) signingFile.inputStream().use(::load) }
val hasSigning = signingFile.isFile &&
    listOf("storeFile", "storePassword", "keyAlias", "keyPassword").all { !signing.getProperty(it).isNullOrEmpty() }

android {
    namespace = "io.github.veigapunk.brineandbrass"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.veigapunk.brineandbrass"
        // Android 8.0: adaptive vector launcher icons need no raster fallback, and every supported device
        // runs the Play-updated Chromium WebView with ES modules, Pointer Events and WebViewAssetLoader.
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }

    signingConfigs {
        if (hasSigning) {
            create("release") {
                storeFile = signingFile.parentFile.resolve(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
                enableV1Signing = false
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (hasSigning) signingConfigs.getByName("release") else null
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }

    packaging {
        resources {
            // Kotlin reflection metadata from transitive androidx libraries; this app has no Kotlin code.
            excludes += "kotlin/**"
        }
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(bundleWebFiles, BundleWebFiles::outputDir)
    }
}

val checkReleaseSigning = tasks.register("checkReleaseSigning") {
    val ok = hasSigning
    val path = signingFile.path
    doLast {
        if (!ok) throw GradleException(
            "Release signing is not configured: $path is missing or incomplete " +
                "(needs storeFile, storePassword, keyAlias, keyPassword). Run tools/build-apk.sh on the owner's " +
                "machine, or point BRINE_AND_BRASS_SIGNING at the signing properties file. No debug-key fallback."
        )
    }
}
tasks.configureEach {
    if (name == "preReleaseBuild") dependsOn(checkReleaseSigning)
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
}

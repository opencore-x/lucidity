cmake_minimum_required(VERSION 3.22.1)
project(lucidity_eou LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)

# Reuse the SDK's compiled recognizer; no inference or decoding implementation
# is duplicated here. Headers MUST match speech-android 0.0.22's core revision.
add_library(speech_sdk SHARED IMPORTED)
set_target_properties(speech_sdk PROPERTIES
  IMPORTED_LOCATION "${SPEECH_SDK_DIR}/jni/${ANDROID_ABI}/libspeech_android.so")
add_library(speech_ort SHARED IMPORTED)
set_target_properties(speech_ort PROPERTIES
  IMPORTED_LOCATION "${SPEECH_SDK_DIR}/jni/${ANDROID_ABI}/libonnxruntime.so")
add_library(speech_litert SHARED IMPORTED)
set_target_properties(speech_litert PROPERTIES
  IMPORTED_LOCATION "${SPEECH_SDK_DIR}/jni/${ANDROID_ABI}/libLiteRt.so")
add_library(lucidity_eou SHARED eou_bridge.cpp)
target_include_directories(lucidity_eou PRIVATE
  third_party/speech-core/include third_party/onnxruntime)
target_link_libraries(lucidity_eou PRIVATE speech_sdk speech_ort speech_litert log)
target_link_options(lucidity_eou PRIVATE "-Wl,-z,max-page-size=16384")

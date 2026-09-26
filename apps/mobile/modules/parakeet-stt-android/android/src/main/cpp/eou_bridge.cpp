#include <jni.h>
#include <memory>
#include <stdexcept>
#include "speech_core/models/onnx_nemotron_streaming_stt.h"

// Despite the core class name, the paths/config select Parakeet EOU 120M,
// exactly as speech-android's PARAKEET_EOU branch does. Never use other weights.
struct Recognizer {
  std::unique_ptr<speech_core::OnnxNemotronStreamingStt> model;
  std::string committed;
  std::string partial;
  size_t since_reset = 0;
  std::vector<float> tail;
};

static Recognizer& instance(jlong handle) {
  if (!handle) throw std::runtime_error("Parakeet has not been prepared");
  return *reinterpret_cast<Recognizer*>(handle);
}
static void error(JNIEnv* env, const std::exception& e) {
  env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), e.what());
}
static void append(std::string& into, const std::string& text) {
  if (text.empty()) return;
  if (!into.empty() && into.back() != ' ' && text.front() != ' ') into += ' ';
  into += text;
}

// The pinned EOU export consumes 320 ms per 640 ms encoder window. Retain
// its unconsumed right context across model endpoints; end_stream() would
// pad/consume it while the EOU latch still suppresses most decoder frames.
static constexpr size_t kShift = 5120;
static void prime(Recognizer& r) {
  r.model->begin_stream(16000);
  const std::vector<float> lead(2 * kShift, 0.0f);
  r.model->push_chunk(lead.data(), lead.size());
  r.since_reset = 0;
  r.tail.clear();
  r.partial.clear();
}
static void feed(Recognizer& r, const float* audio, size_t size, int depth = 0) {
  if (depth > 4) throw std::runtime_error("Could not continue the speech stream");
  for (size_t offset = 0; offset < size; offset += 512) {
    const auto count = std::min(size_t(512), size - offset);
    r.since_reset += count;
    r.tail.insert(r.tail.end(), audio + offset, audio + offset + count);
    if (r.tail.size() > 2 * kShift) r.tail.erase(r.tail.begin(), r.tail.end() - 2 * kShift);
    r.partial += r.model->push_chunk(audio + offset, count).text;
    if (r.model->end_of_utterance()) {
      append(r.committed, r.partial);
      const auto pending = std::min(r.tail.size(), kShift + r.since_reset % kShift);
      const std::vector<float> replay(r.tail.end() - pending, r.tail.end());
      r.model->cancel_stream();
      prime(r);
      feed(r, replay.data(), replay.size(), depth + 1);
    }
  }
}

extern "C" JNIEXPORT jlong JNICALL
Java_my_lucidity_parakeet_core_EouNative_create(JNIEnv* env, jobject, jstring directory) {
  const char* chars = env->GetStringUTFChars(directory, nullptr);
  if (!chars) return 0;
  const std::string dir(chars);
  env->ReleaseStringUTFChars(directory, chars);
  try {
    auto r = std::make_unique<Recognizer>();
    r->model = std::make_unique<speech_core::OnnxNemotronStreamingStt>(
      dir + "/parakeet-eou-encoder.onnx", dir + "/parakeet-eou-decoder.onnx",
      dir + "/parakeet-eou-joint.onnx", dir + "/vocab.json", false);
    return reinterpret_cast<jlong>(r.release());
  } catch (const std::exception& e) { error(env, e); return 0; }
}

extern "C" JNIEXPORT void JNICALL
Java_my_lucidity_parakeet_core_EouNative_begin(JNIEnv* env, jobject, jlong handle) {
  try {
    auto& r = instance(handle);
    r.committed.clear();
    prime(r);
  } catch (const std::exception& e) { error(env, e); }
}

extern "C" JNIEXPORT jstring JNICALL
Java_my_lucidity_parakeet_core_EouNative_push(JNIEnv* env, jobject, jlong handle, jfloatArray samples) {
  try {
    auto& r = instance(handle);
    const auto size = env->GetArrayLength(samples);
    std::vector<float> audio(size);
    env->GetFloatArrayRegion(samples, 0, size, audio.data());
    if (env->ExceptionCheck()) return nullptr;
    feed(r, audio.data(), audio.size());
    auto text = r.committed;
    append(text, r.partial);
    return env->NewStringUTF(text.c_str());
  } catch (const std::exception& e) { error(env, e); return nullptr; }
}

extern "C" JNIEXPORT jstring JNICALL
Java_my_lucidity_parakeet_core_EouNative_finish(JNIEnv* env, jobject, jlong handle) {
  try {
    auto& r = instance(handle);
    auto text = r.committed;
    // EOU's encoder retains right context. A single partial-window flush can
    // omit the final word on an explicit stop; finish decoding that context.
    const std::vector<float> tail(10240, 0.0f);
    r.model->push_chunk(tail.data(), tail.size());
    append(text, r.model->end_stream().text);
    r.partial.clear(); r.committed.clear();
    return env->NewStringUTF(text.c_str());
  } catch (const std::exception& e) { error(env, e); return nullptr; }
}

extern "C" JNIEXPORT void JNICALL
Java_my_lucidity_parakeet_core_EouNative_cancel(JNIEnv* env, jobject, jlong handle) {
  try {
    auto& r = instance(handle);
    r.model->cancel_stream(); r.partial.clear(); r.committed.clear();
  } catch (const std::exception& e) { error(env, e); }
}

extern "C" JNIEXPORT void JNICALL
Java_my_lucidity_parakeet_core_EouNative_destroy(JNIEnv*, jobject, jlong handle) {
  delete reinterpret_cast<Recognizer*>(handle);
}

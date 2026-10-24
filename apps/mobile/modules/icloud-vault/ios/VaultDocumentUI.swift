import UIKit
import QuickLook
import UniformTypeIdentifiers

/// Native file UI. All access is on the main queue; snapshots are disposable
/// local cache files. No preview/editing controller receives a cloud-file URL.
final class VaultDocumentUI: NSObject, UIDocumentPickerDelegate, QLPreviewControllerDataSource, QLPreviewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private var controller: UIViewController?
  private var selection: ((Result<[URL], Error>) -> Void)?
  private var finished: (() -> Void)?
  private var snapshot: URL?

  func pick(from presenter: UIViewController, completion: @escaping (Result<[URL], Error>) -> Void) throws {
    guard controller == nil else { throw VaultFailure.busy }
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
    picker.allowsMultipleSelection = true
    picker.delegate = self
    selection = completion
    controller = picker
    presenter.present(picker, animated: true)
    picker.presentationController?.delegate = self
  }

  func present(_ url: URL, share: Bool, from presenter: UIViewController, completion: @escaping () -> Void) throws {
    guard controller == nil else { throw VaultFailure.busy }
    if !share && !QLPreviewController.canPreview(url as NSURL) { throw VaultFailure.previewUnavailable }
    snapshot = url
    finished = completion
    let next: UIViewController
    if share {
      let activity = UIActivityViewController(activityItems: [url], applicationActivities: nil)
      activity.completionWithItemsHandler = { [weak self] _, _, _, _ in self?.finish() }
      activity.popoverPresentationController?.sourceView = presenter.view
      activity.popoverPresentationController?.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
      next = activity
    } else {
      let preview = QLPreviewController()
      preview.dataSource = self
      preview.delegate = self
      preview.navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(closePreview))
      next = UINavigationController(rootViewController: preview)
    }
    controller = next
    presenter.present(next, animated: true)
    next.presentationController?.delegate = self
  }

  func invalidate() {
    controller?.dismiss(animated: false)
    let callback = selection
    selection = nil
    finish()
    callback?(.failure(VaultFailure.changed))
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    let callback = selection
    selection = nil
    self.controller = nil
    callback?(.success(urls))
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cancelSelection() }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    if selection != nil { cancelSelection() } else { finish() }
  }
  func previewControllerDidDismiss(_ controller: QLPreviewController) { finish() }
  func numberOfPreviewItems(in controller: QLPreviewController) -> Int { snapshot == nil ? 0 : 1 }
  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { snapshot! as NSURL }

  private func cancelSelection() {
    let callback = selection
    selection = nil
    controller = nil
    callback?(.success([]))
  }

  @objc private func closePreview() {
    controller?.dismiss(animated: true) { [weak self] in self?.finish() }
  }

  private func finish() {
    if let snapshot { try? FileManager.default.removeItem(at: snapshot.deletingLastPathComponent()) }
    snapshot = nil
    controller = nil
    let callback = finished
    finished = nil
    callback?()
  }
}

import UserNotifications

class NotificationService: UNNotificationServiceExtension {
    var contentHandler: ((UNNotificationContent) -> Void)?
    var bestAttemptContent: UNMutableNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        bestAttemptContent = (request.content.mutableCopy() as? UNMutableNotificationContent)

        guard
            let best = bestAttemptContent,
            let urlString = request.content.userInfo["imageUrl"] as? String,
            let imageURL = URL(string: urlString)
        else {
            contentHandler(request.content)
            return
        }

        let task = URLSession.shared.downloadTask(with: imageURL) { tempURL, _, _ in
            defer { contentHandler(best) }
            guard let tempURL else { return }
            do {
                let attachment = try UNNotificationAttachment(
                    identifier: "image",
                    url: tempURL,
                    options: nil
                )
                best.attachments = [attachment]
            } catch {}
        }
        task.resume()
    }

    override func serviceExtensionTimeWillExpire() {
        if let handler = contentHandler, let content = bestAttemptContent {
            handler(content)
        }
    }
}

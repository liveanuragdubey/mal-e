// qr-decode.swift: read QR codes in a PNG with macOS's own detector (CoreImage). Used by the checks.
//   swift fixtures/qr-decode.swift <file.png>   prints each decoded message, exits 1 when none
import CoreImage
import Foundation
let args = CommandLine.arguments
guard args.count > 1, let img = CIImage(contentsOf: URL(fileURLWithPath: args[1])) else {
  FileHandle.standardError.write("usage: swift qr-decode.swift <file.png>\n".data(using: .utf8)!); exit(2)
}
let det = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
let found = det.features(in: img).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
for m in found { print(m) }
exit(found.isEmpty ? 1 : 0)

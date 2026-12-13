import Foundation
import Vision

struct Line: Encodable {
    let text: String
    let bbox: [CGFloat]
    let confidence: Float
}
let input = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let assets = input.appendingPathComponent("assets")
let files = FileManager.default.enumerator(at: assets, includingPropertiesForKeys: nil)!
var observations = [String:[Line]]()
for case let url as URL in files where url.pathExtension.lowercased() == "png" {
    try autoreleasepool {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(url: url, options: [:]).perform([request])
        let key = String(url.path.dropFirst(input.path.count + 1))
        observations[key] = (request.results ?? []).compactMap { observation in
            guard let s = observation.topCandidates(1).first else {return nil}
            let b = observation.boundingBox
            return Line(text:s.string,bbox:[b.minX,1-b.maxY,b.maxX,1-b.minY],confidence:s.confidence)
        }
    }
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
try encoder.encode(observations).write(to:URL(fileURLWithPath: CommandLine.arguments[2]), options: .atomic)
print("Scanned",observations.count,"pages")

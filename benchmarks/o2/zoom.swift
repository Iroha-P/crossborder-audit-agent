import Foundation
import Vision
import ImageIO

struct Line: Codable {
    let text: String
    let bbox: [CGFloat]
    let confidence: Float
    var zoomConfidence: Float?
}
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let input = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))
var pages = try JSONDecoder().decode([String:[Line]].self, from: input)
var attempts = 0, confirmed = 0
for (key, lines) in pages {
    for (idx, line) in lines.enumerated() where line.confidence < 0.65 {
        attempts += 1
        try autoreleasepool {
            let url = root.appendingPathComponent(key)
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return }
            let b = line.bbox, w = CGFloat(image.width), h = CGFloat(image.height)
            let box = CGRect(x:b[0]*w, y:b[1]*h, width:(b[2]-b[0])*w, height:(b[3]-b[1])*h)
            guard let crop = image.cropping(to:box.insetBy(dx:-16, dy:-10).integral),
                  let canvas = CGContext(data:nil, width:crop.width*3, height:crop.height*3,
                     bitsPerComponent:8, bytesPerRow:0, space:CGColorSpaceCreateDeviceRGB(),
                     bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
            canvas.interpolationQuality = .high
            canvas.draw(crop,in:CGRect(x:0,y:0,width:canvas.width,height:canvas.height))
            guard let zoom = canvas.makeImage() else { return }
            let request = VNRecognizeTextRequest()
            request.recognitionLanguages = ["zh-Hans","en-US"]
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            try VNImageRequestHandler(cgImage:zoom,options:[:]).perform([request])
            guard let hits = request.results, hits.count == 1,
                  let result = hits[0].topCandidates(1).first, result.string == line.text else { return }
            pages[key]?[idx].zoomConfidence = result.confidence
            if result.confidence >= 0.65 { confirmed += 1 }
        }
    }
}
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
try encoder.encode(pages).write(to:URL(fileURLWithPath: CommandLine.arguments[3]), options:.atomic)
print("Attempts",attempts,"confirmed",confirmed)

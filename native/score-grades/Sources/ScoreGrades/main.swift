import Foundation
import SwiftSoup

private struct ScoreRow: Encodable {
    let sourceOffset: Int?
    let firstRow: Bool
    let details: [String]
    let grade: String
    let passed: Bool
}

private func cleanText(_ element: Element) -> String {
    let raw = (try? element.text()) ?? ""
    return raw
        .split(whereSeparator: { $0.isWhitespace })
        .joined(separator: " ")
}

private func isPassStatusPassed(_ grade: String) -> Bool {
    let normalized = grade.trimmingCharacters(in: .whitespacesAndNewlines)
    if normalized.isEmpty { return true }

    let failedMarkers: Set<String> = ["不通過", "未通過", "FAIL", "FAILED"]
    if failedMarkers.contains(normalized.uppercased()) || failedMarkers.contains(normalized) {
        return false
    }
    return true
}

private func scoreRows(in html: String) throws -> [ScoreRow] {
    guard let document = try? SwiftSoup.parse(html) else { return [] }
    let boxes = try document.select("div.box").array()
    guard let box = boxes.first(where: { box in
        guard let header = try? box.select(".box-header h2").first() else { return false }
        return cleanText(header).contains("歷年學業成績列表")
    }), let table = try box.select("table").first() else { return [] }

    let rows = try table.select("tr").array().compactMap { row -> [Element]? in
        let cells = (try? row.select("td, th").array()) ?? []
        return cells.isEmpty ? nil : cells
    }
    return rows.enumerated().compactMap { index, cells in
        guard cells.count >= 9 else { return nil }
        let gradeColumn = 5
        let grade = cleanText(cells[gradeColumn])
        let details = [cells[0], cells[1], cells[2], cells[3], cells[4], cells[6]].map(cleanText)
        return ScoreRow(
            sourceOffset: cells[0].transcriptSourceOffset,
            firstRow: index == 0,
            details: details,
            grade: grade,
            passed: isPassStatusPassed(grade)
        )
    }
}

@_cdecl("score_alloc")
func scoreAlloc(_ byteCount: Int) -> UnsafeMutablePointer<UInt8> {
    .allocate(capacity: byteCount)
}

@_cdecl("score_free")
func scoreFree(_ pointer: UnsafeMutablePointer<UInt8>) {
    pointer.deallocate()
}

@_cdecl("score_rows")
func parseScoreRows(
    _ input: UnsafePointer<UInt8>, _ count: Int, _ resultLength: UnsafeMutablePointer<UInt32>
) -> UnsafeMutablePointer<UInt8>? {
    do {
        let html = String(decoding: UnsafeBufferPointer(start: input, count: count), as: UTF8.self)
        let result = try JSONEncoder().encode(scoreRows(in: html))
        let output = scoreAlloc(result.count)
        result.copyBytes(to: output, count: result.count)
        resultLength.pointee = UInt32(result.count)
        return output
    } catch {
        return nil
    }
}

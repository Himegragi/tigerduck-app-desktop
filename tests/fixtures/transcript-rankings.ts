// The score portal's ranking heading and seven-column layout follow the pinned Mac parser.
// https://github.com/tigerduck-app/tigerduck-app/blob/dd6112a847118a5d40cfd473fa4c4a57f4449b8e/swift/TigerDuck/School/NTUST/NTUSTScoreParser.swift
const rankingHeader = '<div class="box-header"><h2>排名資料</h2></div>';
const helpHeader = '<div class="box-header"><h2>Help</h2></div>';
const rankingTable = `<table>
  <tr><td>學期</td><td>班排</td><td>系排</td><td>GPA</td>
    <td>累計班排</td><td>累計系排</td><td>累計 GPA</td></tr>
  <tr><td>1142</td><td>2</td><td>5</td><td>4.12</td><td>3</td><td>7</td><td>3.98</td></tr>
</table>`;
const rankingBox = `<div class="box">${rankingHeader}${rankingTable}</div>`;

export const transcriptRankingCases = [
  {
    description: "a ranking-only transcript",
    body: rankingBox,
    parseError: false,
    hasRankings: true,
  },
  {
    description: "a help box mentioning rankings outside its header",
    body: `<div class="box">${helpHeader}<h2>排名資料</h2>${rankingTable}</div>`,
    parseError: true,
  },
  {
    description: "a heading with the header class followed by a genuine help header",
    body: `<div class="box"><h2 class="box-header">排名資料</h2>${helpHeader}${rankingTable}</div>`,
    parseError: true,
  },
  {
    description: "a ranking box nested after a help table",
    body: `<div class="box">${helpHeader}
      <table><tr><td>Help</td></tr></table>${rankingBox}</div>`,
    parseError: false,
    hasRankings: true,
  },
];

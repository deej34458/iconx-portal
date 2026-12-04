'use strict';
// Generates SAMPLE test files (fake people, example.com emails). Not real ICONX data.
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, 'fixtures');

(async () => {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('Brands - Food');
  a.addRow(['Influencer Marketing Contacts (SAMPLE)']);
  a.addRow([]);
  a.addRow(['First Name', 'Last Name', 'Company', 'Job Title', 'Work Email', 'LinkedIn', 'Phone', 'Notes']);
  a.addRow(['Sample', 'Person', 'Mi Tienda', 'Brand Manager', 'sample.person@example.com', 'linkedin.com/in/sample-person', '555-0100', 'Test row']);
  a.addRow(['Alex', 'Tester', 'Whataburger', 'Partnerships Lead', 'alex.tester@example.com', '', '', '']);
  a.addRow(['', '', '', '', '', '', '', '']);
  a.addRow(['Only', 'Name', '', '', '', '', '', '']); // not usable
  const b = wb.addWorksheet('Tech & Delivery');
  b.addRow(['Name', 'Organization', 'Title', 'Email', 'LinkedIn URL', 'Mobile']);
  b.addRow(['Jordan Sample', 'Uber', 'Head of Brand Partnerships', 'jordan.sample@example.com', { text: 'Profile', hyperlink: 'https://www.linkedin.com/in/jordan-sample' }, '']);
  b.addRow(['Casey Example', 'Uber Eats', 'Senior Marketing Manager', 'casey.example@example.com', 'https://linkedin.com/in/casey-example/', '555-0111']);
  b.addRow(['Riley Demo', 'Huber Supply', 'Buyer', 'riley@example.com', '', '']);
  b.addRow(['Jordan Sample', 'Uber', 'Head of Brand Partnerships', 'JORDAN.SAMPLE@example.com', '', '']); // dup in-file
  await wb.xlsx.writeFile(path.join(dir, 'SAMPLE Influencer Marketing Contacts.xlsx'));

  const wb2 = new ExcelJS.Workbook();
  const c = wb2.addWorksheet('NIL Brands');
  c.addRow(['Contact', 'Brand', 'Role', 'E-mail', 'LinkedIn', 'Comments']);
  c.addRow(['Morgan Placeholder', 'Uber', 'Sports Marketing Director', 'morgan.placeholder@example.com', 'linkedin.com/in/morgan-placeholder', 'Met at conference (sample)']);
  c.addRow(['Casey Example', 'Uber Eats', 'Sr. Marketing Mgr', 'casey.example@example.com', '', '']); // dup across files
  const d = wb2.addWorksheet('Camps');
  d.addRow(['Organization', 'Point of Contact', 'Phone', 'Email']);
  d.addRow(['Sample Youth Baseball Camp', 'Pat Coach', '555-0122', 'pat.coach@example.com']);
  await wb2.xlsx.writeFile(path.join(dir, 'SAMPLE File for NIL.xlsx'));

  const opps = [
    ['Mi Tienda', 'Hometown Heroes', 'Sample Player A', 'Bilingual in-store campaign'],
    ['Whataburger', 'Late Night Slugger', 'Sample Player B', 'Post-game meal series'],
    ['Uber', 'Ride to the Diamond', 'Sample Player C', 'Rides to youth camps'],
    ['Brand D', 'Campaign D', 'Sample Camp D', 'Idea D'],
    ['Brand E', 'Campaign E', 'Sample Player E', 'Idea E'],
    ['Brand F', 'Campaign F', 'Sample Player F', 'Idea F'],
    ['Brand G', 'Campaign G', 'Sample Event G', 'Idea G'],
    ['Brand H', 'Campaign H', 'Sample Player H', 'Idea H'],
    ['Brand I', 'Campaign I', 'Sample Player I', 'Idea I'],
    ['Brand J', 'Campaign J', 'Sample Player J', 'Idea J'],
  ];
  const lit = opps.map((o, i) => `    { id: ${i + 1}, brand: '${o[0]}', campaign: "${o[1]}", athlete: '${o[2]}', idea: \`${o[3]}\`, contact: '', email: '', status: 'Pitching', sent: '', followUp: 'TBD' },`).join('\n');
  fs.writeFileSync(path.join(dir, 'SAMPLE ICONX-Dashboard.html'), `<!doctype html><html><head><title>ICONX Dashboard (SAMPLE)</title></head><body>
<div id="app"></div>
<script>
  // starter data
  const STARTERS = [
${lit}
  ];
  const STAGES = ['Draft','Sent'];
  function render() { /* ... */ }
</script></body></html>`);
  fs.writeFileSync(path.join(dir, 'SAMPLE dashboard-backup.json'), JSON.stringify({ version: 2, savedAt: '2026-11-20', deals: opps.slice(0, 3).map((o, i) => ({ brand: o[0], campaignName: o[1], athleteOrEvent: o[2], campaignIdea: o[3], status: ['Replied', 'Sent', 'Meeting'][i], dateSent: '11/10/2026', followUpDate: '2026-11-24', nextAction: 'Check in' })) }, null, 2));
  console.log('fixtures written');
})();

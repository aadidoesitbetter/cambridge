const { test } = require('node:test');
const assert = require('node:assert/strict');
const { source } = require('./source.cjs');
const { classifyAdapter, eligible, matchesEndpoint } = source('src/shared/links.ts');
const { VideoStats } = source('src/shared/stats.ts');

test('dedicated links use adapter metadata, never an address prefix or arbitrary Ethernet alias', () => {
  assert.equal(classifyAdapter('Microsoft Wi-Fi Direct Virtual Adapter #2'), 'direct');
  assert.equal(classifyAdapter('Apple Mobile Device Ethernet #3'), 'usb');
  assert.equal(classifyAdapter('Ethernet 2'), 'lan');
  assert.equal(classifyAdapter('VMware Virtual Ethernet Adapter for VMnet1'), 'lan');
  const lan = {mode:'lan',address:'172.20.10.3'};
  const usb = {mode:'usb',address:'10.0.0.5'};
  const direct = {mode:'direct',address:'10.0.1.1'};
  const all = [lan,usb,direct,{mode:'usb',address:'169.254.0.5'},{mode:'direct',isLoopback:true}];
  assert.deepEqual(eligible(all,'direct'),[direct]);
  assert.deepEqual(eligible(all,'usb'),[usb]);
  assert.deepEqual(eligible([lan],'usb'),[]);
  assert.equal(matchesEndpoint('candidate:1 1 udp 12 x.local 999 typ host','10.0.1.1'),false);
  assert.equal(matchesEndpoint('candidate:1 1 udp 12 10.0.1.1 999 typ srflx','10.0.1.1'),false);
});

test('actual route follows selected ICE pair when adapter changes and clears on unknown IP', () => {
  const stats = new VideoStats();
  const sample = address => stats.sample([
    {id:'v',type:'inbound-rtp',kind:'video',transportId:'t'},
    {id:'t',type:'transport',selectedCandidatePairId:'selected'},
    {id:'selected',type:'candidate-pair',localCandidateId:'local'},
    {id:'local',type:'local-candidate',address,protocol:'udp'}
  ],'receive',[{address:'10.0.0.1',mode:'direct',name:'Local Area Connection* 9'},
    {address:'10.0.0.2',mode:'usb',name:'Ethernet 2'}]);
  assert.equal(sample('10.0.0.1').link,'direct');
  assert.equal(sample('10.0.0.2').link,'usb');
  assert.equal(sample('hidden.local').link,null);
});

'use strict';
// Reads and checks store/identity.json. Also runnable on its own:
//   node store/identity-check.js            exits 0 when filled in, 3 when values are still missing
const fs = require('fs');
const path = require('path');

const STORE_ID = /^9[A-Z0-9]{11}$/;

function problems(identity) {
  const list = [];
  const value = (key) => String(identity?.[key] || '').trim();
  const placeholder = (text) => !text || /REPLACE/i.test(text);
  if (placeholder(value('identityName'))) list.push('identityName is missing (Package/Identity/Name).');
  else if (!/^[A-Za-z0-9.-]{3,50}$/.test(value('identityName'))) list.push('identityName may only contain letters, digits, dots and dashes.');
  if (placeholder(value('publisher'))) list.push('publisher is missing (Package/Identity/Publisher, starts with CN=).');
  else if (!/^CN=/.test(value('publisher'))) list.push('publisher must be copied whole, starting with CN=.');
  if (placeholder(value('publisherDisplayName'))) list.push('publisherDisplayName is missing (Package/Properties/PublisherDisplayName).');
  // The Store ID is optional for building; without it update notices cannot link to the Store page.
  if (value('storeId') && !placeholder(value('storeId')) && !STORE_ID.test(value('storeId').toUpperCase())) list.push('storeId should look like 9NXXXXXXXXXX (12 characters).');
  return list;
}

function readIdentity(file) {
  const identity = JSON.parse(fs.readFileSync(file, 'utf8'));
  const found = problems(identity);
  if (found.length) throw new Error(`store/identity.json is not filled in yet:\n- ${found.join('\n- ')}`);
  const storeId = String(identity.storeId || '').trim().toUpperCase();
  return {
    identityName: identity.identityName.trim(),
    publisher: identity.publisher.trim(),
    publisherDisplayName: identity.publisherDisplayName.trim(),
    storeId: STORE_ID.test(storeId) ? storeId : ''
  };
}

module.exports = { problems, readIdentity, STORE_ID };

if (require.main === module) {
  try {
    readIdentity(path.join(__dirname, 'identity.json'));
    console.log('store/identity.json is filled in.');
  } catch (error) {
    console.log(error.message);
    process.exit(3);
  }
}

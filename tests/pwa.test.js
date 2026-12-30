'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const request = require('supertest');
const { prepareEnv, loadApp, login, extractCsrf } = require('./helpers');
prepareEnv();

describe('Application installable', () => {
  let app, db;
  before(async () => { ({ app, db } = await loadApp()); });
  after(async () => { await require('../src/db').closeDb(); });

  it('sert le manifeste, les icônes, le service worker et les pages publiques sans connexion', async () => {
    const m = await request(app).get('/manifest.webmanifest');
    assert.equal(m.status, 200);
    assert.match(m.headers['content-type'], /application\/manifest\+json/);
    const manifest = JSON.parse(m.text);
    assert.equal(manifest.name, 'Cabinet dentaire OFR');
    assert.equal(manifest.short_name, 'OFR');
    assert.equal(manifest.lang, 'fr');
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.equal(manifest.display, 'standalone');
    assert.deepEqual(manifest.icons.map(i => [i.sizes, i.purpose]), [
      ['192x192','any'], ['512x512','any'], ['512x512','maskable']
    ]);
    const icons = [...manifest.icons.map(i => [i.src, Number(i.sizes.split('x')[0])]), ['/public/icons/apple-touch-icon.png',180]];
    for (const [url,size] of icons) {
      const res = await request(app).get(url);
      assert.equal(res.status,200,url);
      assert.match(res.headers['content-type'], /image\/png/);
      const png=fs.readFileSync(path.join(__dirname,'..',url.replace('/public/','public/')));
      assert.equal(png.readUInt32BE(16),size);
      assert.equal(png.readUInt32BE(20),size);
    }
    const sw=await request(app).get('/sw.js');
    assert.equal(sw.status,200);
    assert.match(sw.headers['content-type'], /application\/javascript/);
    assert.equal(sw.headers['service-worker-allowed'],'/');
    const offline=await request(app).get('/hors-ligne');
    assert.equal(offline.status,200);
    assert.match(offline.text,/Vous êtes hors connexion/);
    const install=await request(app).get('/installer');
    assert.equal(install.status,200);
    assert.match(install.text,/Sur l’écran d’accueil/);
    assert.match(install.text,/Chrome/);
    assert.match(install.text,/id="pwa-install-button".*hidden/);
    const loginPage=await request(app).get('/connexion');
    for(const text of ['rel="manifest"','name="theme-color"','apple-mobile-web-app-capable','name="mobile-web-app-capable"','apple-mobile-web-app-status-bar-style','apple-mobile-web-app-title','rel="apple-touch-icon"','viewport-fit=cover','/public/js/pwa.js']) {
      assert.ok(loginPage.text.includes(text),text);
    }
    assert.equal((await request(app).get('/patients')).status,302);
  });

  it('conserve et renouvelle la session pendant 30 jours, puis permet la déconnexion', async () => {
    const agent=request.agent(app);
    await login(request,agent);
    const check=(res)=>{
      const cookie=(res.headers['set-cookie']||[]).find(c=>c.startsWith('cabinet.sid='));
      assert.ok(cookie,'cookie renouvelé');
      assert.match(cookie,/HttpOnly/i);
      assert.match(cookie,/SameSite=Lax/i);
      const expires=new Date(cookie.match(/Expires=([^;]+)/i)[1]).getTime();
      assert.ok(Math.abs(expires-Date.now()-30*86400000)<10000);
    };
    const page=await agent.get('/parametres');
    assert.equal(page.status,200);
    assert.ok(page.text.includes('href="/installer"'));
    check(page);
    const row=await db.prepare('SELECT sid, sess FROM sessions').all();
    let found=false;
    for(const r of row){
      const s=JSON.parse(r.sess);
      if(s.user){
        found=true;
        s.cookie.originalMaxAge=12*3600000;
        s.cookie.expires=new Date(Date.now()+12*3600000).toISOString();
        await db.prepare('UPDATE sessions SET sess=?, expired=? WHERE sid=?').run(JSON.stringify(s),Date.now()+12*3600000,r.sid);
      }
    }
    assert.ok(found);
    check(await agent.get('/patients'));
    const upgraded=await db.prepare('SELECT sess, expired FROM sessions').all();
    assert.ok(upgraded.some(r=>JSON.parse(r.sess).user && Number(r.expired)>Date.now()+29*86400000));
    const current=await agent.get('/');
    const out=await agent.post('/deconnexion').type('form').send({_csrf:extractCsrf(current.text)});
    assert.equal(out.status,302);
    assert.equal((await agent.get('/patients')).status,302);
  });

  it('ne met en cache ni les pages ni les envois et affiche la page hors connexion', async () => {
    const handlers={};
    const stores=new Map();
    let offline=false;
    const origin='https://cabinet.example';
    const key=k=>typeof k==='string'?new URL(k,origin).href:k.url;
    const caches={
      async open(name){
        if(!stores.has(name))stores.set(name,new Map());
        const store=stores.get(name);
        return {
          async put(k,v){store.set(key(k),v);},
          async match(k){return store.get(key(k));}
        };
      },
      async keys(){return [...stores.keys()];},
      async delete(name){return stores.delete(name);}
    };
    const self={location:{origin},addEventListener(n,f){handlers[n]=f;},async skipWaiting(){},clients:{async claim(){}}};
    const fakeFetch=async (input)=>{
      if(offline)throw new Error('offline');
      const u=key(input);
      const type=u.endsWith('.css')?'text/css':u.endsWith('.js')?'application/javascript':u.endsWith('.png')?'image/png':'text/html';
      const res=new Response('contenu '+new URL(u).pathname,{headers:{'Content-Type':type}});
      Object.defineProperty(res,'type',{value:'basic'});
      return res;
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/pwa/sw.js'),'utf8'),{
      self,caches,fetch:fakeFetch,URL,Response,Promise,Error
    });
    let pending;
    handlers.install({waitUntil(p){pending=p;}});
    await pending;
    async function run(url,method='GET',mode='cors',accept='*/*'){
      let response;
      handlers.fetch({
        request:{url:new URL(url,origin).href,method,mode,headers:new Headers({Accept:accept})},
        respondWith(p){response=Promise.resolve(p);}
      });
      return response;
    }
    assert.match(await (await run('/patients','GET','navigate')).text(),/patients/);
    assert.equal(await run('/connexion','POST','navigate'),undefined);
    assert.equal(await run('/public/uploads/radiographs/test.png'),undefined);
    assert.equal(await run('/api/patients'),undefined);
    assert.equal(await run('/recus/export.csv'),undefined);
    assert.equal(await run('https://other.example/public/css/app.css'),undefined);
    await run('/public/js/care.js');
    for(const store of stores.values()){
      for(const url of store.keys()){
        const p=new URL(url).pathname;
        assert.ok(p==='/hors-ligne'||p.startsWith('/public/'),p);
        assert.ok(!p.startsWith('/public/uploads/'));
      }
    }
    offline=true;
    assert.match(await (await run('/patients','GET','navigate')).text(),/hors-ligne/);
    assert.match(await (await run('/public/css/app.css')).text(),/app.css/);
  });
});

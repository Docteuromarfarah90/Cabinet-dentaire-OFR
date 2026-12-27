'use strict';
const session = require('express-session');
const {getDb} = require('../db');
class SqliteSessionStore extends session.Store {
  async get(sid, callback) {
    try {
      const row = await getDb().prepare('SELECT sess, expired FROM sessions WHERE sid = ?').get(sid);
      if (!row) return callback(null, null);
      if (row.expired < Date.now()) {
        await getDb().prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        return callback(null, null);
      }
      return callback(null, JSON.parse(row.sess));
    } catch (error) {
      return callback(error);
    }
  }
  async set(sid, sess, callback) {
    try {
      const maxAge = sess.cookie && sess.cookie.maxAge ? sess.cookie.maxAge : 24 * 60 * 60 * 1000;
      const expired = Date.now() + maxAge;
      await getDb().prepare(`INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
           ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired`).run(sid, JSON.stringify(sess), expired);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
  async destroy(sid, callback) {
    try {
      await getDb().prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
  touch(sid, sess, callback) {
    this.set(sid, sess, callback);
  }
}
module.exports = SqliteSessionStore;


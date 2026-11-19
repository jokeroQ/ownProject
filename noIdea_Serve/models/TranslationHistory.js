const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');
module.exports = sequelize.define('TranslationHistory', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  original: { type: DataTypes.TEXT, allowNull: false },
  translated: { type: DataTypes.TEXT('medium'), allowNull: false },
  source: { type: DataTypes.STRING(10), allowNull: false },
  target: { type: DataTypes.STRING(10), allowNull: false },
  provider: { type: DataTypes.STRING(32), allowNull: false },
}, { tableName: 'translation_history', timestamps: true, createdAt: 'created_at', updatedAt: false,
  indexes: [{ fields: ['user_id', 'id'] }] });

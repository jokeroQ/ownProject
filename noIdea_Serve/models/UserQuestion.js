const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');
module.exports = sequelize.define('UserQuestion', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  category_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'question_categories', key: 'id' }, onDelete: 'CASCADE' },
  question: { type: DataTypes.TEXT, allowNull: false },
  answer: { type: DataTypes.TEXT('medium'), allowNull: false },
  fingerprint: { type: DataTypes.STRING(64), allowNull: false },
}, {
  tableName: 'user_questions', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at',
  indexes: [{ unique: true, fields: ['user_id', 'category_id', 'fingerprint'] }],
});

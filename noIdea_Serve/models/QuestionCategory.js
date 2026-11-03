const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');
module.exports = sequelize.define('QuestionCategory', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  name: { type: DataTypes.STRING(40), allowNull: false },
}, {
  tableName: 'question_categories', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at',
  indexes: [{ unique: true, fields: ['user_id', 'name'] }],
});

const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');
module.exports = sequelize.define('UserSeriesPlayback', {
  user_id: { type: DataTypes.INTEGER, primaryKey: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
  series_id: { type: DataTypes.STRING(100), primaryKey: true },
  item: { type: DataTypes.JSON, allowNull: false },
  content: { type: DataTypes.JSON, allowNull: false },
}, { tableName: 'user_series_playback', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at' });
